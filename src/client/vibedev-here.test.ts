// The tab's one copy of the installation: what it says before the server has, how it follows a
// running installation to its end, and when the window is called for.
import assert from "node:assert/strict";
import { scopeLabel } from "./settings.js";
import {
  askInstall,
  installNow,
  offerInstall,
  putInstallOff,
  startInstall,
  vibedevHere,
  watchInstall,
} from "./vibedev-here.js";

import type { InstallReply } from "./vibedev-here.js";

/** What the server answers next, or an error to answer with. */
let answer: InstallReply | Error = new Error("dsh is starting");
const calls: Array<string> = [];

globalThis.fetch = Object.assign((_input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  calls.push(init?.method ?? "GET");

  return answer instanceof Error
    ? Promise.reject(answer)
    : Promise.resolve(new Response(JSON.stringify(answer)));
}, globalThis.fetch);

/** The timer the store set last, run by hand: a test does not wait for a real one. */
const timer: { run?: () => void; cleared: number } = { cleared: 0 };

Object.assign(globalThis, {
  setTimeout: (fn: () => void) => {
    timer.run = fn;

    return 1;
  },
  clearTimeout: () => {
    timer.cleared += 1;
  },
});

/** Whether something is waiting to run. */
const pending = () => timer.run !== undefined;

/** Run the pending timer and let what it started settle. */
const elapse = async () => {
  const { run } = timer;
  delete timer.run;
  run?.();
  await askInstall();
};

assert.equal(vibedevHere(), undefined, "nothing is claimed before the server has said");

await askInstall();

assert.equal(vibedevHere(), undefined, "nor by an answer that did not come");

assert.equal(pending(), false, "and nothing is asked again on its own");

assert.equal(scopeLabel("user", undefined), "~/.claude/settings.json");

// A box on a Claude login of the person's own.
answer = { needed: false };

await askInstall();

assert.equal(vibedevHere(), false);

// FK Claude on the VibeDev account, nothing installed. Callers that ask together share a request.
answer = { needed: true, state: "missing", bytes: 160, received: 0 };

calls.length = 0;

await Promise.all([askInstall(), askInstall()]);

assert.deepEqual(calls, ["GET"]);

assert.equal(vibedevHere(), true);

assert.equal(installNow()?.offered, false, "a session that opens on FK Claude calls for no window");

assert.equal(scopeLabel("user", "claude-code"), "FK Claude's settings.json");

assert.equal(
  scopeLabel("user", "claude-code-devbox"),
  "~/.claude/settings.json",
  "another box keeps its own",
);

assert.equal(scopeLabel("local", "claude-code"), "settings.local.json");

offerInstall();

assert.equal(installNow()?.offered, true);

await askInstall();

assert.equal(installNow()?.offered, true, "an answer leaves the window as it is");

// Started from the window, which is put away while it runs, and followed to its end.
answer = { needed: true, state: "installing", bytes: 160, received: 0 };

calls.length = 0;

const started = startInstall();

assert.equal(installNow()?.state, "installing", "the click shows at once");

await started;

assert.deepEqual(calls, ["POST"]);

putInstallOff();

answer = { needed: true, state: "installing", bytes: 160, received: 80 };

await elapse();

assert.equal(installNow()?.received, 80);

assert.equal(installNow()?.offered, false, "progress does not bring the window back");

answer = new Error("dsh is restarting");

await elapse();

assert.equal(installNow()?.received, 80, "a missed answer changes nothing");

assert.ok(pending(), "and is asked for again");

answer = { needed: false, state: "ready", bytes: 160, received: 160 };

await elapse();

assert.equal(installNow()?.justDone, true, "the end is worth a word");

timer.run?.();

assert.equal(installNow()?.justDone, false, "for a moment");

assert.equal(installNow()?.needed, false);

// An installation that was there all along is no news.
await askInstall();

assert.equal(installNow()?.justDone, false);

// A start that does not go through says why, and can be tried again.
answer = new Error("Failed to fetch");

await startInstall();

assert.equal(installNow()?.state, "failed");

assert.equal(installNow()?.problem, "Failed to fetch");

assert.equal(installNow()?.needed, true);

const before = timer.cleared;

watchInstall()();

assert.ok(timer.cleared > before, "the disposer stops following");

console.log("vibedev-here ok");
