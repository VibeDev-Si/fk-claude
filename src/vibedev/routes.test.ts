// The panel's routes on the VibeDev account: nothing here signs the person's own Claude Code in or
// out, updates it or reads its plan, and the installation of FK Claude's own copy can be followed.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { serverText } from "../locale.js";
import { registerSessionRoutes } from "../sessions.js";
import { registerUsageRoute } from "../usage.js";
import { fakeRouteHost, objectOf, parseJson, serveRoutes } from "../test-context.js";
import type { FakeRouteHost } from "../test-context.js";
import type { JsonValue } from "../dsh.js";
import { tempDir } from "../test-tmp.js";
import { VibedevHost } from "./host.js";

// The registry and Anthropic's usage endpoint are both out of reach.
globalThis.fetch = Object.assign(
  () => Promise.reject(new Error("no network in this test")),
  globalThis.fetch,
);

const ROUTE = "/dsh-oh-my-claude";
const tmp = tempDir("omc-vibedev-routes-");
const host = new VibedevHost(join(tmp, "claude-code"));
const calls = join(tmp, "calls.log");

/** What the stand-in program was started for. */
const called = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []);

mkdirSync(dirname(host.program.path), { recursive: true });

writeFileSync(
  host.program.path,
  `#!/bin/sh\necho "$@ | $CLAUDE_CONFIG_DIR" >> "${calls}"\necho "2.1.355 (Claude Code)"\n`,
);

chmodSync(host.program.path, 0o755);

const logins: Array<boolean> = [];
let started = 0;

const box = { configDir: host.configDir, command: host.program.path, sshHost: "" };
const sessions = fakeRouteHost();

registerSessionRoutes(sessions.ctx, {
  log: () => {},
  projectDir: () => [],
  projectsDir: [],
  startedIds: async () => [],
  claudeIdOf: (id: string) => id,
  configDir: host.configDir,
  command: host.program.path,
  sshBoxesPath: join(tmp, "ssh-boxes.json"),
  instanceFor: () => box,
  onLoginStatus: (_provider, loggedIn) => {
    logins.push(loggedIn);
  },
  claudeInstall: {
    status: () => ({ needed: started === 0, ...host.program.status() }),
    start: () => {
      started += 1;
    },
  },
});

/** One request to a registration's handler: its status and decoded body. */
const respond = async (
  routes: FakeRouteHost,
  method: string,
  url: string,
  body?: JsonValue,
): Promise<{ status: number; body: { [key: string]: JsonValue } }> => {
  const { send } = await serveRoutes(routes.handler);

  const answer = await send(
    method,
    `${ROUTE}${url}`,
    body === undefined ? undefined : JSON.stringify(body),
  );

  return { status: answer.status, body: objectOf(parseJson(answer.text)) };
};

{
  const { body } = await respond(sessions, "GET", "/status?provider=claude-code");

  assert.equal(body.vibedev, true);
  assert.equal(body.version, "2.1.355 (Claude Code)");
  assert.equal(body.loggedIn, false);
  assert.deepEqual(called(), ["--version |"], "only its version was asked for");
}

for (const action of ["start", "logout"]) {
  const { status, body } = await respond(sessions, "POST", `/ssh-boxes/login/${action}`, {
    host: "",
  });

  assert.equal(status, 409, action);
  assert.equal(body.error, serverText("vibedevLoginHere"));
}

assert.equal((await respond(sessions, "GET", "/claude-update?host=")).status, 404);

assert.equal(
  (await respond(sessions, "POST", "/claude-update?host=", { run: true })).status,
  404,
  "there is nothing to update here",
);

assert.deepEqual(called(), ["--version |"], "no login, logout or update was run");

{
  const before = await respond(sessions, "GET", "/claude-install");

  assert.equal(before.body.needed, true);
  assert.equal(before.body.version, host.program.status().version);
  assert.equal(started, 0, "looking starts nothing");

  const after = await respond(sessions, "POST", "/claude-install");

  assert.equal(started, 1);
  assert.equal(after.body.needed, false);
  assert.equal((await respond(sessions, "DELETE", "/claude-install")).status, 405);
}

{
  const usage = fakeRouteHost();
  const asked: Array<string> = [];

  registerUsageRoute(
    usage.ctx,
    () => {},
    async () => {
      asked.push("identity");

      return { host: "here", email: null };
    },
    { home: host.configDir, realHome: host.configDir, command: host.program.path },
  );

  for (const url of ["/usage", "/usage/breakdown?force=1"]) {
    const { status, body } = await respond(usage, "GET", url);

    assert.equal(status, 200);
    assert.deepEqual(body, { ok: false, vibedev: true, error: serverText("noPlanUsage") });
  }

  assert.deepEqual(asked, []);
  assert.deepEqual(called(), ["--version |"], "no `claude -p /usage` was run");
}

process.exit(0);
