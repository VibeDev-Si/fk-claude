// The adapter on the VibeDev account: what it lists, where its Claude Code goes, and what it says
// while nobody is signed in or its Claude Code is not installed yet. No Claude Code runs here.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { Config } from "../adapter/config.js";
import { ClaudeCodeAdapter } from "../adapter/class.js";
import { claudeSessionId, projectDirName } from "../adapter/transcript-watch.js";
import { serverText } from "../locale.js";
import { childEnv } from "../process.js";
import { cliEnvFor, probeRuntime } from "../sessions.js";
import { CLAUDE_HOME } from "../state.js";
import { fakePluginContext, fakeSession } from "../test-context.js";
import { tempDir } from "../test-tmp.js";
import { FULL_WINDOW, VibedevHost, vibedevHostAt } from "./host.js";

const TOKEN = "vdat_of-the-account";

/** What the stand-in gateway was asked, and by whom. */
const asked: Array<string> = [];

const gateway = createServer((req, res) => {
  asked.push(`${req.url} ${req.headers.authorization}`);
  res.setHeader("content-type", "application/json");
  res.end(
    JSON.stringify({
      data: ["claude-opus-5-6", "claude-haiku-4-5"].map((id) => ({
        id,
        display_name: id,
        model_family: { id: "claude" },
        protocol: "anthropic",
        capabilities: {
          context_window: id === "claude-haiku-4-5" ? 200_000 : FULL_WINDOW,
          reasoning_levels: ["low", "high"],
          allowed_endpoints: ["/v1/messages"],
        },
      })),
    }),
  );
});

await new Promise<void>((resolve) => {
  gateway.listen(0, "127.0.0.1", resolve);
});

const address = gateway.address();

assert.ok(address !== null && typeof address === "object");

const origin = `http://127.0.0.1:${address.port}`;

// Everything but the stand-in is out of bounds, Anthropic's own API first of all.
const realFetch = globalThis.fetch;
const outside: Array<string> = [];

const guarded = (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const { href } = new URL(new Request(input).url);

  if (!href.startsWith(origin)) {
    outside.push(href);

    return Promise.reject(new Error(`asked ${href}`));
  }

  return realFetch(input, init);
};

globalThis.fetch = Object.assign(guarded, realFetch);

/** The account as the VibeDev plugin tells it; the test signs it in and out. */
const account = { signedIn: true, token: TOKEN as string | undefined };
const cwd = tempDir("omc-vibedev-cwd-");
const named: Array<string> = [];

const ctx = fakePluginContext({
  on() {},
  sessions: { get: () => fakeSession({ header: { cwd } }) },
  agents: { get: () => undefined },
  services: {
    vibedevMedia: {
      account: async () => ({ gatewayOrigin: origin, signedIn: account.signedIn }),
      runtime: {
        http: {
          origin,
          options: {
            resolveCredential: async () =>
              account.token === undefined ? undefined : { token: account.token, kind: "plugin" },
            rejectToken: async () => {},
          },
        },
      },
    },
  },
});

process.env.ANTHROPIC_API_KEY = "sk-ant-theirs";

process.env.ANTHROPIC_BASE_URL = "https://theirs.example";

const host = new VibedevHost(join(tempDir("omc-vibedev-mount-"), "claude-code"));
const adapter = new ClaudeCodeAdapter(ctx, Config({}), host);

adapter.registration = {
  replace: () => {
    named.push(adapter.providerInfo("claude-code").name);
  },
};

// Its own folder and its own program, whatever `claude` this computer has.
assert.equal(adapter.claudeHome, host.configDir);

assert.equal(adapter.config.command, host.program.path);

assert.equal(vibedevHostAt(adapter.claudeHome), host);

// Claude Code goes to the relay with the relay's own value. Neither the account's token nor a login
// of the person's own is in its environment.
{
  const relay = await host.ready();
  const env = await adapter["claudeEnv"]();

  assert.deepEqual(env, {
    ANTHROPIC_BASE_URL: relay.baseUrl,
    ANTHROPIC_AUTH_TOKEN: relay.key,
  });

  const child = childEnv(process.env, adapter.localEnvOverride());

  assert.equal(child.ANTHROPIC_BASE_URL, relay.baseUrl);
  assert.equal(child.ANTHROPIC_AUTH_TOKEN, relay.key);
  assert.equal("ANTHROPIC_API_KEY" in child, false);
  assert.equal(child.CLAUDE_CONFIG_DIR, host.configDir);

  // A short `claude` call from a settings route gets the same.
  const short = cliEnvFor(adapter.claudeHome);

  assert.equal(short.CLAUDE_CONFIG_DIR, host.configDir);
  assert.equal(short.ANTHROPIC_BASE_URL, relay.baseUrl);
  assert.equal("ANTHROPIC_API_KEY" in short, false);
}

// The models are the gateway's, listed before there is a Claude Code: picking one is what offers to
// install it. Only a message waits for it.
{
  assert.equal(adapter.needsInstall(), true);
  assert.deepEqual((await adapter.listModels("claude-code")).map((m) => m.id).toSorted(), [
    "claude-haiku-4-5",
    "claude-opus-5-6",
  ]);
  assert.ok(asked.every((line) => line.endsWith(`Bearer ${TOKEN}`)));

  await assert.rejects(
    adapter.prepare({ provider: "claude-code", model: "claude-opus-5-6", messages: [] }),
    (error) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, serverText("cliInstallNeeded"));

      return true;
    },
  );
  assert.deepEqual(await adapter.skillDoctor("s1"), {
    ok: false,
    error: serverText("cliInstallNeeded"),
  });
}

// The window FK Claude's settings start with is nobody's choice; one in a settings file is.
{
  const settings = join(host.configDir, "settings.json");

  assert.equal(await adapter["sizedWindow"]("claude-opus-5-6", cwd), undefined);
  writeFileSync(settings, JSON.stringify({ autoCompactWindow: 300_000 }));
  assert.equal(await adapter["sizedWindow"]("claude-opus-5-6", cwd), undefined);
}

// Engine mode starts Claude Code without any settings file, FK Claude's own among them. The window
// kept there is handed over all the same, and changing it replaces the process on the next turn.
{
  const settings = join(host.configDir, "settings.json");

  mkdirSync(dirname(host.program.path), { recursive: true });
  writeFileSync(host.program.path, "#!/bin/sh\nexit 1\n", { mode: 0o755 });

  const engine = new ClaudeCodeAdapter(ctx, Config({ isolate: true }), host);

  const prepared = async (window: number) => {
    writeFileSync(settings, JSON.stringify({ autoCompactWindow: window }));

    const { args, spec } = await engine.prepare({
      provider: "claude-code",
      model: "claude-opus-5-6",
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
    });

    assert.equal(args[args.indexOf("--setting-sources") + 1], "", "no settings file is read");

    return { settings: args[args.indexOf("--settings") + 1] ?? "", key: spec.engine };
  };

  const full = await prepared(FULL_WINDOW);
  const less = await prepared(300_000);

  assert.equal(JSON.parse(full.settings).autoCompactWindow, FULL_WINDOW);
  assert.equal(JSON.parse(less.settings).autoCompactWindow, 300_000);
  assert.notEqual(full.key, less.key);
  rmSync(host.program.path);
}

// Signed out, the provider and its list say which login is missing, and it is not Claude's.
{
  account.signedIn = false;
  account.token = undefined;
  await assert.rejects(adapter.listModels("claude-code"), (error) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, serverText("vibedevLoggedOut"));

    return true;
  });
  assert.equal(named.at(-1), `${adapter.displayName} (${serverText("vibedevNotLoggedIn")})`);

  // Signed in again.
  account.signedIn = true;
  account.token = TOKEN;
  await adapter.listModels("claude-code");
  assert.equal(named.at(-1), adapter.displayName);

  // A login that cannot be renewed this moment is still a login.
  account.token = undefined;
  await assert.rejects(adapter.listModels("claude-code"), (error) => {
    assert.ok(error instanceof Error);
    assert.equal(error.message, serverText("relayNoToken"));

    return true;
  });
  assert.equal(named.at(-1), adapter.displayName);
  account.token = TOKEN;
}

// No failed turn asks for a Claude login.
{
  adapter.noteTurnLogin("s1", { is_error: true, api_error_status: 401, result: "Not logged in" });
  assert.equal(adapter.loginNeeded.size, 0);
  assert.equal(adapter.providerInfo("claude-code").name, adapter.displayName);
}

// The status asks no `claude auth status`, and says that there is no Claude login here.
{
  const status = await probeRuntime(host.configDir, host.program.path, "");

  assert.equal(status.vibedev, true);
  assert.equal(status.loggedIn, false);
  assert.deepEqual(status.problem, { kind: "missing" });
}

// A conversation held before FK Claude had a folder of its own goes on: its transcript is brought
// over under either of the two ids it can have.
for (const id of ["7b1f7d0e-0000-4000-8000-000000000001", "a-dsh-session"]) {
  const claudeId = id === "a-dsh-session" ? claudeSessionId(id) : id;
  const project = projectDirName(cwd);
  const theirs = join(CLAUDE_HOME, "projects", project, `${claudeId}.jsonl`);

  mkdirSync(dirname(theirs), { recursive: true });
  writeFileSync(theirs, "{}\n");
  await adapter["importTranscripts"](cwd, id);
  assert.ok(existsSync(join(host.configDir, "projects", project, `${claudeId}.jsonl`)));
  assert.ok(existsSync(theirs), "theirs stays");
}

assert.deepEqual(outside, [], "nothing but the gateway was asked");

globalThis.fetch = realFetch;

gateway.close();

process.exit(0);
