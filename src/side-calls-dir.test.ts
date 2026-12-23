// The folder side calls run in: Windows must be able to start a program there, and the one of an
// earlier version, which it could not, does not stay behind.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { auxCwd, STATE_DIR } from "./state.js";

const old = join(STATE_DIR, "aux");

mkdirSync(old, { recursive: true });

const cwd = await auxCwd();

assert.equal(dirname(cwd), STATE_DIR);

assert.ok(statSync(cwd).isDirectory());

// The names Windows keeps for devices, alone or with an extension.
assert.doesNotMatch(basename(cwd), /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i);

const run = spawnSync(process.execPath, ["-e", "console.log(process.cwd())"], {
  cwd,
  encoding: "utf8",
});

assert.equal(run.error, undefined);

assert.equal(basename(run.stdout.trim()), basename(cwd));

assert.equal(existsSync(old), process.platform !== "win32");

console.log("side calls dir ok");
