// The adapter on the VibeDev account: what it lists, where its Claude Code goes, and what it says
// while nobody is signed in or its Claude Code is not installed yet. No Claude Code runs here.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { Config } from "../adapter/config.js";
import { ClaudeCodeAdapter } from "../adapter/class.js";
import { Notifier } from "../adapter/notify.js";
import type { TurnRecord } from "../adapter/turn.js";
import { claudeSessionId, projectDirName } from "../adapter/transcript-watch.js";
import { asSessionId } from "../dsh.js";
import type { SubprocessRuntime } from "../dsh.js";
import { serverText } from "../locale.js";
import { hub } from "../events.js";
import type { OmcEvent } from "../events.js";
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

  if (req.url === "/api/v1/model-plaza/prices") {
    const price = { currency: "CNY", unit: "token", input_per_million: 6, output_per_million: 30 };
    const official = { currency: "USD", input_per_million: 4 };

    res.end(
      JSON.stringify({
        data: {
          display_fx: { rate: 7 },
          models: [{ id: "claude-opus-5-5", pricing: price, official }],
        },
      }),
    );

    return;
  }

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
  // The models are asked for with the account's login, the prices without any.
  assert.deepEqual([...new Set(asked)].toSorted(), [
    "/api/v1/model-plaza/prices undefined",
    `/v1/models Bearer ${TOKEN}`,
  ]);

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

// A session's turns come with what VibeDev charges for them. The first tab may be ahead of the price
// list: it gets the turns at once, and the prices when they are in.
{
  const turn: TurnRecord = {
    at: 1,
    costUsd: 2,
    durationMs: 1000,
    apiMs: 900,
    turns: 1,
    input: 1,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
  };

  const router = { ...turn, via: "127.0.0.1:15721" };
  const early = new ClaudeCodeAdapter(ctx, Config({}), new VibedevHost(tempDir("omc-prices-")));
  const heard: Array<OmcEvent> = [];
  const { publish } = hub;

  hub.publish = (event) => void heard.push(event);

  try {
    // One of dsh-oh-my-claude's turns, which it marked with the gateway's name, and one of a router.
    early.turnBuffer.set("s-paid", [turn, { ...turn, via: new URL(origin).host }, router]);

    const first = early.turnsReply("s-paid");

    assert.equal(first.rate, undefined);
    assert.equal(first.turns.length, 3);

    for (let i = 0; i < 400 && heard.length === 0; i++) {
      await sleep(5);
    }

    const priced = [{ ...turn, costCny: 3 }, { ...turn, costCny: 3 }, router];

    assert.deepEqual(heard, [
      { kind: "turns", session: "s-paid", data: early.turnsReply("s-paid") },
    ]);
    assert.deepEqual(early.turnsReply("s-paid").turns, priced);
    assert.equal(early.turnsReply("s-paid").rate, 7);
    assert.equal(
      early.turnsReply("s-paid").total.costUsd,
      4,
      "the gateway's two, not the router's",
    );

    // Claude on an SSH box runs on that box's own login.
    early.hostLabelFor = () => "box";
    assert.equal(early.turnsReply("s-paid").rate, undefined);
    assert.equal(early.turnsReply("s-paid").turns[0], turn);
  } finally {
    hub.publish = publish;
    early.turnBuffer.delete("s-paid");
  }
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

// Whatever starts it, FK Claude's own Claude Code gets its system prompt in a file. dsh's prompt with
// a few plugins is longer than Windows takes on a command line, and there no session could start.
{
  const started: Array<ReadonlyArray<string>> = [];

  const seam: Pick<SubprocessRuntime, "spawn"> = {
    spawn: (spec) => {
      started.push(spec.argv);

      const pipe = new PassThrough();

      return {
        stdin: pipe,
        stdout: pipe,
        stderr: pipe,
        done: Promise.resolve({ exitCode: 0, signal: null }),
        terminate: () => {},
      };
    },
  };

  const over = Object.assign(new ClaudeCodeAdapter(ctx, Config({ spawn: "dsh" }), host), {
    subprocess: seam,
  });

  const prompt = "你是 dsh 的助手。".repeat(8000);

  over.spawner()(host.program.path, ["-p", "--system-prompt", prompt, "--verbose"], cwd);
  over.spawner()("/usr/local/bin/claude", ["-p", "--system-prompt", prompt], cwd);

  const [ours = [], theirs = []] = started;

  assert.deepEqual(ours.toSpliced(3, 1), [
    host.program.path,
    "-p",
    "--system-prompt-file",
    "--verbose",
  ]);
  assert.equal(readFileSync(ours[3] ?? "", "utf8"), prompt);

  // A Claude Code of the person's own may be too old for that, so there it is the last resort.
  assert.equal(theirs.includes("--system-prompt-file"), process.platform === "win32");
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

// Phone notices are left to VibeDev, whatever an earlier dsh-oh-my-claude had set up.
{
  const { schedule } = Notifier.prototype;
  let sent = 0;

  Notifier.prototype.schedule = () => {
    sent++;
  };

  adapter["notifyLater"]("s1", "finished");
  Notifier.prototype.schedule = schedule;
  assert.equal(sent, 0);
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

// A conversation held before FK Claude had a folder of its own goes on, whichever of its two ids it
// has there: Claude Code resumes it, under an id that only FK Claude's device uses.
{
  mkdirSync(dirname(host.program.path), { recursive: true });
  writeFileSync(host.program.path, "#!/bin/sh\nexit 1\n", { mode: 0o755 });

  const project = projectDirName(cwd);

  const started = async (sessionId: string) => {
    const { args } = await adapter.prepare({
      provider: "claude-code",
      model: "claude-opus-5-6",
      sessionId: asSessionId(sessionId),
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
    });

    const at = args.findIndex((arg) => arg === "--resume" || arg === "--session-id");

    return args.slice(at, at + 2);
  };

  for (const id of ["7b1f7d0e-0000-4000-8000-000000000001", "a-dsh-session"]) {
    const old = id === "a-dsh-session" ? claudeSessionId(id) : id;
    const theirs = join(CLAUDE_HOME, "projects", project, `${old}.jsonl`);

    mkdirSync(dirname(theirs), { recursive: true });
    writeFileSync(theirs, `${JSON.stringify({ sessionId: old })}\n`);

    const now = adapter.claudeIdOf(id);

    assert.notEqual(now, old);
    assert.deepEqual(await started(id), ["--resume", now]);
    assert.equal(
      readFileSync(join(host.configDir, "projects", project, `${now}.jsonl`), "utf8"),
      `${JSON.stringify({ sessionId: now })}\n`,
    );
    assert.ok(existsSync(theirs), "theirs stays");
  }

  // A new conversation starts under such an id too.
  assert.deepEqual(await started("a-new-one"), ["--session-id", adapter.claudeIdOf("a-new-one")]);
  assert.notEqual(adapter.claudeIdOf("a-new-one"), claudeSessionId("a-new-one"));

  // The person's own Claude Code keeps the ids it always had.
  const own = new ClaudeCodeAdapter(ctx, Config({ account: "claude" }), undefined);

  assert.equal(own.claudeIdOf("a-new-one"), claudeSessionId("a-new-one"));
  rmSync(host.program.path);
}

assert.deepEqual(outside, [], "nothing but the gateway was asked");

globalThis.fetch = realFetch;

gateway.close();

process.exit(0);
