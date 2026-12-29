// Offline self-check: bun src/session-heal.test.ts. A fake dsh: a persistence whose read-open
// refuses a log with an open tool call the way dsh 0.1.7 does, and a catalog whose restore does
// the same; real files under DSH_OMC_STATE_DIR.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { STATE_DIR, loadSessionRepairs } from "./state.js";
import { frame, readLog } from "./session-repair.js";
import type { Catalog, Row } from "./session-repair.js";
import { healLog, probeLoad, rawLogPath, repairsSummary } from "./session-heal.js";
import type { HealHost } from "./session-heal.js";
import { writeFileSync } from "node:fs";

const dir = join(STATE_DIR, "heal-test");

mkdirSync(dir, { recursive: true });

/** A row with seq, time and data, the shape the repair reads. */
const ev = (seq: number, type: string, data: Row["data"], extra: Partial<Row> = {}): Row => ({
  type,
  seq,
  time: seq,
  data,
  ...extra,
});

/** A v4 log: a system head, then a turn stopped with a native call open (no tool/result). */
const stoppedRows = (): Array<Row> => [
  ev(
    0,
    "system/message",
    {
      turn: 1,
      step: 1,
      message: { id: "sys", role: "system", content: [], source: { kind: "system-prompt" } },
    },
    { surfaceOp: "append" },
  ),
  ev(1, "turn/start", { turn: 1 }),
  ev(2, "step/start", { turn: 1, step: 1 }),
  ev(
    3,
    "assistant/message",
    {
      turn: 1,
      step: 1,
      message: {
        role: "assistant",
        id: "m",
        source: { kind: "model", provider: "p", model: "m" },
        content: [{ type: "tool-call", id: "open", name: "bash" }],
      },
    },
    { surfaceOp: "append", sourceEventSeqs: [] },
  ),
  ev(4, "tool/call", { turn: 1, step: 1, callId: "open", name: "bash", arguments: "{}" }),
  ev(5, "step/end", { turn: 1, step: 1 }),
  ev(6, "turn/end", { turn: 1, reason: "aborted" }),
];

/** dsh 0.1.7's rule, as both the fake load and the fake catalog apply it. */
const refusalOf = (rows: ReadonlyArray<Row>): string | undefined => {
  const open = new Set<string>();

  for (const r of rows) {
    if (r.type === "tool/call" && typeof r.data?.callId === "string") {
      open.add(r.data.callId);
    }

    const answered = r.data?.message?.toolCallId ?? r.data?.message?.source?.callId;

    if (r.type === "tool/result" && typeof answered === "string") {
      open.delete(answered);
    }

    if (r.type === "step/end" && open.size > 0) {
      return "step/end leaves unresolved tool call";
    }
  }

  return undefined;
};

/** Write a log file as two frames, header then rows. */
const writeFixture = (file: string, rows: Array<Row>) => {
  const header = { type: "session", version: 4, id: "s1", cwd: "/w" };
  writeFileSync(
    file,
    Buffer.concat([
      frame(JSON.stringify(header) + "\n"),
      frame(rows.map((r) => JSON.stringify(r)).join("\n") + "\n"),
    ]),
  );
};

const catalog: Catalog = {
  currentVersion: 4,
  createRestore() {
    const rows: Array<Row> = [];

    return {
      decodeRow(row: Row) {
        rows.push(row);
      },
      finish() {
        const why = refusalOf(rows);

        if (why) {
          throw new Error(why);
        }
      },
    };
  },
};

/** A host over one directory of logs named `<id>.zstd`; `open` reads the file and applies the
 *  rule, `opens` counts the calls, `alwaysRefuse` makes every open fail (the rollback case). */
function hostFor(opts: { alwaysRefuse?: boolean } = {}) {
  const opens: Array<string> = [];
  const logs: Array<string> = [];

  const host: HealHost = {
    persistence: {
      list: async () => logs.map((id) => ({ header: { id, cwd: "/w" } })),
      open: async (id, ...args) => {
        assert.deepEqual(args, ["read"]);
        opens.push(id);
        const file = join(dir, `${id}.zstd`);

        if (!existsSync(file)) {
          const e = new Error("no such session");
          e.name = "SessionPersistenceNotFoundError";
          throw e;
        }

        const { rows } = readLog(file);
        const why = opts.alwaysRefuse ? "still refused after the rewrite" : refusalOf(rows);

        if (why) {
          throw new Error(why);
        }

        return { read: async () => ({ events: rows }), close: async () => {} };
      },
      locate: (meta) => ({ kind: "jsonl", path: join(dir, `${meta.id}.zstd`) }),
    },
    catalog: async () => catalog,
    stateDir: dir,
    log: () => {},
  };

  return { host, opens, logs };
}

// A known refusal: the log is rewritten with a .bak beside it, the closing result is in, and the
// record says healed.
{
  const { host } = hostFor();
  const file = join(dir, "s1.zstd");
  writeFixture(file, stoppedRows());
  assert.equal(await probeLoad(host, "s1"), "step/end leaves unresolved tool call");
  const record = await healLog(host, "s1", file, "step/end leaves unresolved tool call");
  assert.equal(record.verdict, "healed");
  assert.deepEqual(record.did, { droppedCalls: 0, addedHead: false, closedCalls: 1 });
  assert.equal(existsSync(record.bak ?? ""), true, "a .bak sits beside the log");
  assert.equal(
    readLog(file).rows.some((r) => r.type === "tool/result"),
    true,
    "the closing result is in the rewritten log",
  );
  assert.equal(await probeLoad(host, "s1"), undefined, "and dsh loads it now");
  assert.equal((await loadSessionRepairs(dir)).logs.s1?.verdict, "healed");
}

// A log that loads but whose first surface row is not the system head: the probe says headless,
// and the heal adds the head.
{
  const { host } = hostFor();
  const file = join(dir, "s1.zstd");
  writeFixture(
    file,
    stoppedRows()
      .slice(1)
      .concat([
        ev(
          7,
          "tool/result",
          {
            turn: 1,
            step: 1,
            message: {
              toolCallId: "open",
              source: { kind: "tool", callId: "open" },
              content: [],
              role: "tool",
              id: "r",
            },
          },
          { surfaceOp: "append", sourceEventSeqs: [4] },
        ),
      ])
      .map((r, i) => ({ ...r, seq: i, time: i })),
  );
  // Put the result before step/end so the rule is happy and only the head is missing.
  const rows = readLog(file).rows;
  const result = rows.find((r) => r.type === "tool/result")!;
  const ordered = rows.filter((r) => r.type !== "tool/result");
  ordered.splice(
    ordered.findIndex((r) => r.type === "step/end"),
    0,
    result,
  );
  writeFixture(
    file,
    ordered.map((r, i) => ({ ...r, seq: i, time: i })),
  );
  assert.equal(await probeLoad(host, "s1"), "headless");
  const record = await healLog(host, "s1", file, "headless");
  assert.equal(record.verdict, "healed");
  assert.equal(record.did?.addedHead, true);
  assert.equal(await probeLoad(host, "s1"), undefined);
}

// A refusal the repair has nothing for: the record says unknown and the file is untouched.
{
  const { host } = hostFor();
  const file = join(dir, "s1.zstd");
  writeFixture(file, stoppedRows());
  const before = readFileSync(file);

  const record = await healLog(
    host,
    "s1",
    file,
    "V3 catalog migration requires explicit historical child facts",
  );

  assert.equal(record.verdict, "unknown");
  assert.deepEqual(readFileSync(file), before);
  const mismatch = await healLog(host, "other", file, "step/end leaves unresolved tool call");
  assert.equal(mismatch.verdict, "unknown");
  assert.deepEqual(readFileSync(file), before);
}

// The second proof fails: the .bak goes back and the record says rolled back.
{
  const { host } = hostFor({ alwaysRefuse: true });
  const file = join(dir, "s1.zstd");
  writeFixture(file, stoppedRows());
  const before = readFileSync(file);
  const record = await healLog(host, "s1", file, "step/end leaves unresolved tool call");
  assert.equal(record.verdict, "rolled-back");
  assert.match(record.reason ?? "", /still refused/);
  assert.deepEqual(readFileSync(file), before, "the original is back, byte for byte");
}

// The path dsh names in a refusal.
assert.equal(
  rawLogPath(
    "wake session-bbc4e917: resume failed: step/end leaves unresolved tool call x (raw log: /home/u/.dsh/sessions/--w--/session-bbc4e917/session.v4.jsonl.zstd)",
  ),
  "/home/u/.dsh/sessions/--w--/session-bbc4e917/session.v4.jsonl.zstd",
);

assert.equal(rawLogPath("no path here"), undefined);

// A concurrent edit while the format catalog loads wins over a proposed repair.
{
  const { host } = hostFor();
  const file = join(dir, "s1.zstd");
  writeFixture(file, stoppedRows());
  const replacement = [...stoppedRows(), ev(8, "x", { callId: "new" })];
  let edited: Buffer | undefined;

  host.catalog = async () => {
    writeFixture(file, replacement);
    edited = readFileSync(file);

    return catalog;
  };

  const result = await healLog(host, "s1", file, "step/end leaves unresolved tool call");
  assert.equal(result.verdict, "unknown");
  assert.deepEqual(readFileSync(file), edited);
}

// One decoded budget spans all frames, including the header. Refusal never publishes a partial repair.
{
  const { host, opens } = hostFor();
  const file = join(dir, "s1.zstd");
  const header = JSON.stringify({ type: "session", id: "s1", version: 4 }) + "\n";
  const part = frame(JSON.stringify({ type: "x", value: "z".repeat(1024 * 1024) }) + "\n");
  const before = Buffer.concat([frame(header), ...Array<Buffer>(17).fill(part)]);
  writeFileSync(file, before);
  const result = await healLog(host, "s1", file, "headless");
  assert.equal(result.verdict, "unknown");
  assert.equal(result.bak, undefined);
  assert.deepEqual(opens, []);
  assert.deepEqual(readFileSync(file), before);
  assert.ok(repairsSummary(await loadSessionRepairs(dir), 0).unknown > 0);
  assert.equal(repairsSummary(await loadSessionRepairs(dir), Date.now() + 1).unknown, 0);
}

console.log("session-heal: ok");
