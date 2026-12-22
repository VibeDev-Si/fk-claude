import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
  // A conversation from before FK Claude had its own folder.
  const theirs = tempDir("omc-their-claude-");
  const kept = join(theirs, "projects", "-w", "s1.jsonl");
  const here = (...path: Array<string>) => join(host.configDir, ...path);

  put(kept, "old\n");
  put(join(theirs, "projects", "-w", "s1", "subagents", "a.jsonl"), "child\n");
  put(join(theirs, "file-history", "s1", "f@v1"), "file\n");

  await host.importTranscript("-w", "s1", theirs);

  assert.equal(readFileSync(here("projects", "-w", "s1.jsonl"), "utf8"), "old\n");
  assert.ok(existsSync(here("projects", "-w", "s1", "subagents", "a.jsonl")));
  assert.ok(existsSync(here("file-history", "s1", "f@v1")));
  assert.equal(readFileSync(kept, "utf8"), "old\n", "theirs stays where it was");

  // From here on the conversation goes on in FK Claude's folder; theirs is not read again.
  writeFileSync(here("projects", "-w", "s1.jsonl"), "old\nnew\n");
  await host.importTranscript("-w", "s1", theirs);
  assert.equal(readFileSync(here("projects", "-w", "s1.jsonl"), "utf8"), "old\nnew\n");

  await host.importTranscript("-w", "unknown", theirs);
  assert.ok(!existsSync(here("projects", "-w", "unknown.jsonl")));
}

console.log("vibedev host: ok");
