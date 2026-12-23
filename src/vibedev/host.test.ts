import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { claudeSessionId } from "../adapter/transcript-watch.js";
import { CHILD_ENV, SECURE_STORAGE_ENV, childEnv } from "../process.js";
import { STATE_DIR } from "../state.js";
import { tempDir } from "../test-tmp.js";
import { FULL_WINDOW, VibedevHost, claudeRoot } from "./host.js";
import type { RelayUpstream } from "./relay.js";

const nobody: RelayUpstream = {
  origin: () => undefined,
  credential: async () => undefined,
  signedIn: async () => false,
  log: () => {},
};

const put = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

{
  assert.equal(claudeRoot({ home: "/app" }, {}), join("/app", "claude-code"));
  assert.equal(
    claudeRoot(undefined, { DSH_HOME: "/the/real/one" }),
    join(STATE_DIR, "claude-code"),
    "a test run never lands in the folder of the app it was started from",
  );
}

const root = join(tempDir("omc-vibedev-host-"), "claude-code");
const host = new VibedevHost(root);

{
  assert.throws(() => host.childEnv({}), /relay/, "no Claude starts before the relay");
  host.connect(nobody);

  const relay = await host.ready();

  assert.deepEqual(await host.ready(), relay, "the address stays the same");

  const settings = join(host.configDir, "settings.json");

  assert.deepEqual(JSON.parse(readFileSync(settings, "utf8")), {
    autoCompactWindow: FULL_WINDOW,
    skipWebFetchPreflight: true,
  });

  if (process.platform !== "win32") {
    assert.equal(statSync(root).mode & 0o777, 0o700, "the conversations are this user's alone");
  }

  // A second start finds what the person changed and leaves it.
  writeFileSync(settings, '{"theme":"dark"}');

  const again = new VibedevHost(root);

  again.connect(nobody);
  await again.ready();
  assert.equal(readFileSync(settings, "utf8"), '{"theme":"dark"}');

  const theirs = {
    ANTHROPIC_API_KEY: "sk-ant-theirs",
    ANTHROPIC_AUTH_TOKEN: "theirs",
    ANTHROPIC_BASE_URL: "https://their.router",
    ANTHROPIC_DEFAULT_OPUS_MODEL: "their-model",
    CLAUDE_CONFIG_DIR: "/their/.claude",
    CLAUDE_CODE_OAUTH_TOKEN: "theirs",
    CLAUDE_CODE_USE_BEDROCK: "1",
    CLAUDE_CODE_AUTO_COMPACT_WINDOW: "200000",
    CLAUDECODE: "1",
    [SECURE_STORAGE_ENV]: "",
  };

  const rest = { GH_TOKEN: "theirs", CLAUDE_CODE_GIT_BASH_PATH: "D:/Git/bin/bash.exe" };
  const base = { PATH: "/usr/bin", ...theirs, ...rest };
  const env = childEnv(base, host.childEnv(base));

  delete env.PATH;
  assert.deepEqual(
    env,
    {
      ...CHILD_ENV,
      ...rest,
      ANTHROPIC_BASE_URL: relay.baseUrl,
      ANTHROPIC_AUTH_TOKEN: relay.key,
      CLAUDE_CONFIG_DIR: host.configDir,
      [SECURE_STORAGE_ENV]: host.configDir,
      CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      DISABLE_DOCTOR_COMMAND: "1",
      DISABLE_INSTALLATION_CHECKS: "1",
      DISABLE_TELEMETRY: "1",
      DISABLE_UPDATES: "1",
    },
    "nothing of the person's own Claude Code is left, and everything else is",
  );
}

// The windows its settings name, for a Claude that is started without any settings file.
{
  const own = new VibedevHost(join(tempDir("omc-vibedev-windows-"), "claude-code"));
  const file = join(own.configDir, "settings.json");

  assert.equal(await own.windows(), undefined, "no settings yet");
  own.connect(nobody);
  await own.ready();
  assert.deepEqual(await own.windows(), { autoCompactWindow: FULL_WINDOW });

  const perModel = {
    "claude-opus-5-6": { autoCompactWindow: 300_000, effortLevel: "high" },
    "claude-sonnet-5-6": { effortLevel: "low" },
    "claude-haiku-5-5": { autoCompactWindow: "auto" },
    "claude-fable-5-1": { autoCompactWindow: "big" },
  };

  writeFileSync(file, JSON.stringify({ theme: "dark", modelSettings: perModel }));
  assert.deepEqual(
    await own.windows(),
    {
      modelSettings: {
        "claude-opus-5-6": { autoCompactWindow: 300_000 },
        "claude-haiku-5-5": { autoCompactWindow: "auto" },
      },
    },
    "the windows and nothing else",
  );

  for (const text of ['{"theme":"dark"}', '{"autoCompactWindow":"big"}', "[]", "{"]) {
    writeFileSync(file, text);
    assert.equal(await own.windows(), undefined, text);
  }
}

{
  const NAMES = ["NO_PROXY", "no_proxy"];
  const direct = (base: NodeJS.ProcessEnv) => NAMES.map((name) => host.childEnv(base)[name]);

  assert.deepEqual(direct({ NO_PROXY: "corp" }), [undefined, undefined], "no proxy, no change");

  const added = "corp,127.0.0.1,localhost";

  assert.deepEqual(direct({ https_proxy: "http://p:1", no_proxy: "corp" }), [added, added]);
  assert.deepEqual(
    direct({ HTTPS_PROXY: "http://p:1", NO_PROXY: "localhost, 127.0.0.1" }),
    ["localhost,127.0.0.1", "localhost,127.0.0.1"],
    "listed once",
  );
}

{
  // A conversation begun in the person's own Claude Code goes on under an id of FK Claude's: the
  // same id from this folder's device would be one session on two devices.
  const theirs = tempDir("omc-their-claude-");
  const here = (...path: Array<string>) => join(host.configDir, ...path);
  const idOf = (sessionId: string) => host.ids.of(sessionId)[0] ?? "";

  /** Two rows of session `id`; the second quotes a path and a row that have the id in them. */
  const rows = (id: string, quoted = id) =>
    [
      { type: "user", sessionId: id, message: { role: "user", content: "hi" } },
      { sessionId: id, text: `/p/${quoted}/tool-results/a.txt {"sessionId":"${quoted}"}` },
    ]
      .map((row) => `${JSON.stringify(row)}\n`)
      .join("");

  await host.ids.settle();

  const s1 = idOf("s1");
  const kept = join(theirs, "projects", "-w", "s1.jsonl");

  put(kept, rows("s1"));
  put(join(theirs, "projects", "-w", "s1", "subagents", "a.jsonl"), "child\n");
  put(join(theirs, "file-history", "s1", "f@v1"), "file\n");

  await host.importTranscript("-w", "s1", theirs);

  assert.ok(!["s1", claudeSessionId("s1")].includes(s1));
  assert.equal(
    readFileSync(here("projects", "-w", `${s1}.jsonl`), "utf8"),
    rows(s1, "s1"),
    "its rows are the new session's, and what was said is not touched",
  );
  assert.ok(existsSync(here("projects", "-w", s1, "subagents", "a.jsonl")));
  assert.ok(existsSync(here("file-history", s1, "f@v1")));
  assert.ok(!existsSync(here("projects", "-w", "s1.jsonl")));
  assert.equal(readFileSync(kept, "utf8"), rows("s1"), "theirs stays where it was");

  if (process.platform !== "win32") {
    assert.equal(statSync(here("projects", "-w", `${s1}.jsonl`)).mode & 0o777, 0o600);
  }

  // From here on the conversation goes on in FK Claude's folder; theirs is not read again.
  writeFileSync(here("projects", "-w", `${s1}.jsonl`), "old\nnew\n");
  await host.importTranscript("-w", "s1", theirs);
  assert.equal(readFileSync(here("projects", "-w", `${s1}.jsonl`), "utf8"), "old\nnew\n");

  await host.importTranscript("-w", "unknown", theirs);
  assert.ok(!existsSync(here("projects", "-w", `${idOf("unknown")}.jsonl`)));

  // FK Claude up to 0.1.3 kept the person's id, and went on under it here: this folder's copy is
  // the one with all that was said. It is set aside, so that version cannot go on from it later.
  for (const [sessionId, old] of [
    ["s2", "s2"],
    ["s3", claudeSessionId("s3")],
  ] as const) {
    const names = () =>
      readdirSync(here("projects", "-w"))
        .filter((name) => name.startsWith(old))
        .toSorted();

    put(join(theirs, "projects", "-w", `${old}.jsonl`), "less\n");
    put(here("projects", "-w", `${old}.jsonl`), rows(old));
    put(here("projects", "-w", old, "tool-results", "a.txt"), "result\n");

    await host.importTranscript("-w", sessionId, theirs);

    const now = idOf(sessionId);

    assert.equal(readFileSync(here("projects", "-w", `${now}.jsonl`), "utf8"), rows(now, old));
    assert.ok(existsSync(here("projects", "-w", now, "tool-results", "a.txt")));
    assert.ok(existsSync(here("projects", "-w", old, "tool-results", "a.txt")), "named by path");
    assert.deepEqual(
      names().map((name) => name.replace(/-\d+$/, "-")),
      [old, `${old}.jsonl.replaced-`],
    );
  }

  // Claude Code's device id is another one: the conversation goes on under another id again, with
  // what was said here since.
  put(here(".claude.json"), JSON.stringify({ userID: "device-a" }));
  await host.ids.settle();
  assert.equal(idOf("s1"), s1, "the first device id is the one its own first request made");
  put(here(".claude.json"), JSON.stringify({ userID: "device-b" }));
  await host.ids.settle();
  assert.notEqual(idOf("s1"), s1);
  await host.importTranscript("-w", "s1", theirs);
  assert.equal(readFileSync(here("projects", "-w", `${idOf("s1")}.jsonl`), "utf8"), "old\nnew\n");
}

console.log("vibedev host: ok");
