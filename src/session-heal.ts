// Restore and restart wakes repair only the requested session.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { errorText } from "./process.js";
import {
  knownRefusal,
  migrate,
  readLog,
  repair,
  restoreBak,
  SURFACE,
  writeLog,
} from "./session-repair.js";
import type { Catalog } from "./session-repair.js";
import { recordRepair, trace } from "./state.js";
import type { SessionRepairRecord, SessionRepairsFile } from "./state.js";

/** A session log header as `list()` hands it: the id and cwd `locate` needs. */
export interface HealHeader {
  id: string;
  cwd?: string;
}

/** What the heal needs from dsh: the persistence service with the two calls the plugin's mirror
 *  type lacks today, and the catalog loader. `locate` is optional because dsh 0.1.5 and 0.1.6
 *  are not known to have it; without it the on-open and
 *  wake paths still work from the error text. */
export interface HealHost {
  persistence: {
    list(): Promise<ReadonlyArray<HealHeader | { header: HealHeader; sizeBytes?: number }>>;
    open(
      id: string,
      access: "read",
    ): Promise<{
      read?(offset: number): Promise<{ events: ReadonlyArray<{ type: string }> }>;
      close(): Promise<void>;
    }>;
    locate?(meta: { id: string; cwd?: string }): { kind: string; path: string };
  };
  /** dsh's catalog, or undefined when it cannot be found; then nothing is written. */
  catalog(): Promise<Catalog | undefined>;
  stateDir: string;
  log(level: "info" | "warn", message: string): void;
}

/** The plugin's own word for a log that loads today and is refused after its first live turn. */
export const HEADLESS = "headless";

/** The trace line for every verdict, in the same log the wake path writes. */
const note = (host: HealHost, line: string) => trace(join(host.stateDir, "resume.log"), line);

/** The header out of either shape `list()` answers. */
export const headerOf = (item: HealHeader | { header: HealHeader }): HealHeader =>
  "header" in item ? item.header : item;

/** Ask dsh to load the log the way a click would, without taking its write lock. Undefined when
 *  it loads with a system head; the sentinel `"headless"` when it loads but its first surface
 *  row (`SURFACE`) is not a `system/message`, the shape a restore seeded before #101 that has
 *  not had a live turn yet (it loads today and is refused from the first reload after that
 *  turn); otherwise the refusal text. The headless check reads the events the read-open already
 *  decoded, so it costs no second parse. A not-found error reads as undefined: nothing to heal. */
export async function probeLoad(host: HealHost, id: string): Promise<string | undefined> {
  let handle: Awaited<ReturnType<HealHost["persistence"]["open"]>>;

  try {
    // Restore must still accept a healthy log larger than the automatic repair budget.
    handle = await host.persistence.open(id, "read");
  } catch (error) {
    if (error instanceof Error && error.name === "SessionPersistenceNotFoundError") {
      return undefined;
    }

    return errorText(error);
  }

  try {
    const events = handle.read ? (await handle.read(0)).events : [];
    const first = events.find((e) => SURFACE.has(e.type));

    return first !== undefined && first.type !== "system/message" ? HEADLESS : undefined;
  } catch (error) {
    return errorText(error);
  } finally {
    await handle.close().catch(() => {});
  }
}

/** The path dsh named in a refusal, `(raw log: /abs/path)`, or undefined when the text has none. */
export function rawLogPath(message: string): string | undefined {
  return /\(raw log: ([^)]+)\)/.exec(message)?.[1];
}

/** `stat` the log for the record's freshness pair; zeros when the file is gone. */
async function statPair(path: string): Promise<{ mtimeMs: number; size: number }> {
  try {
    const st = await stat(path);

    return { mtimeMs: st.mtimeMs, size: st.size };
  } catch {
    return { mtimeMs: 0, size: 0 };
  }
}

/** Heal one refused log in place: decode, `repair()`, prove with the catalog, write with a
 *  `.bak`, prove again through dsh's own load, roll back if that second proof fails. Records the
 *  verdict under the session id and returns it. Never throws for a refusal; a file that cannot
 *  be read at all is recorded as `unknown` with the read error as its reason. */
export async function healLog(
  host: HealHost,
  id: string,
  path: string,
  reason: string,
): Promise<SessionRepairRecord> {
  const settle = async (record: SessionRepairRecord): Promise<SessionRepairRecord> => {
    await recordRepair(host.stateDir, id, record);

    const what = record.did
      ? `drops ${record.did.droppedCalls}, head ${record.did.addedHead}, closes ${record.did.closedCalls}`
      : (record.reason ?? "");

    await note(host, `heal ${id}: ${record.verdict} (${what}) ${path}`);

    if (record.verdict !== "fine") {
      host.log(
        record.verdict === "healed" ? "info" : "warn",
        `session log ${record.verdict}: ${id} (${what})`,
      );
    }

    return record;
  };

  const unknown = async (why: string): Promise<SessionRepairRecord> =>
    settle({
      path,
      ...(await statPair(path)),
      verdict: "unknown",
      reason: why.slice(0, 300),
      at: Date.now(),
    });

  if (!knownRefusal(reason)) {
    return unknown("unrecognized refusal");
  }

  const before = await statPair(path);
  const catalog = await host.catalog();

  if (catalog === undefined) {
    return unknown("no session-format catalog");
  }

  let log: ReturnType<typeof readLog>;

  try {
    log = readLog(path, 16 * 1024 * 1024);
  } catch (error) {
    return unknown(`read failed: ${errorText(error)}`);
  }

  if (log.header.id !== id || log.header.type !== "session") {
    return unknown("session identity mismatch");
  }

  // readLog owns these rows. Only the catalog validator needs a separate copy.
  const fixed = repair(log.rows, log.header.version);
  const refused = migrate(catalog, log.header, structuredClone(fixed.rows));

  if (refused !== undefined) {
    return unknown(refused);
  }

  if (!fixed.addedHead && fixed.droppedCalls === 0 && fixed.closedCalls === 0) {
    return unknown(`nothing to repair for: ${reason.slice(0, 200)}`);
  }

  const current = await statPair(path);

  if (current.mtimeMs !== before.mtimeMs || current.size !== before.size) {
    return unknown("session changed during repair");
  }

  const bak = writeLog(path, log.header, fixed.rows);

  const did = {
    droppedCalls: fixed.droppedCalls,
    addedHead: fixed.addedHead,
    closedCalls: fixed.closedCalls,
  };

  const again = await probeLoad(host, id);

  if (again === undefined) {
    return settle({ path, ...(await statPair(path)), verdict: "healed", bak, did, at: Date.now() });
  }

  restoreBak(path, bak);

  return settle({
    path,
    ...(await statPair(path)),
    verdict: "rolled-back",
    reason: again.slice(0, 300),
    bak,
    at: Date.now(),
  });
}

/** What the panel's notice counts: verdicts newer than the dismissal, and the newest one's time.
 *  `reseeded` counts as healed: the session opens again, with the old log kept as .bak. */
export interface RepairsSummary {
  healed: number;
  unknown: number;
  rolledBack: number;
  /** The newest counted entry's `at`, 0 when nothing counted; a dismissal records it. */
  at: number;
  /** The sessions still refused for a reason the plugin cannot mend, for the reseed button. */
  refused: Array<{ id: string }>;
}

/** The summary the panel shows: entries newer than `seenAt`, counted by verdict, and the newest
 *  entry's time so a dismissal can name it. */
export function repairsSummary(file: SessionRepairsFile, seenAt: number): RepairsSummary {
  const out: RepairsSummary = { healed: 0, unknown: 0, rolledBack: 0, at: 0, refused: [] };

  for (const [id, rec] of Object.entries(file.logs)) {
    if (rec.at <= seenAt) {
      continue;
    }

    if (rec.verdict === "healed" || rec.verdict === "reseeded") {
      out.healed++;
    } else if (rec.verdict === "unknown") {
      out.unknown++;
      out.refused.push({ id });
    } else if (rec.verdict === "rolled-back") {
      out.rolledBack++;
    } else {
      continue;
    }

    out.at = Math.max(out.at, rec.at);
  }

  return out;
}
