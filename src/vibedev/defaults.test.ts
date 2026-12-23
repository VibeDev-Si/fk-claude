// How the switches start on the VibeDev account, asked of the code that reads each one, and that
// turning one off is remembered.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { engineOverlay, enginePresets } from "../adapter/engine-mode.js";
import { Config } from "../adapter/config.js";
import { KEEPER_OFF, spawnModeFor } from "../adapter/spawn-mode.js";
import { contextDrops } from "../context-sources.js";
import { readHints, startSwitchesOn, updateHints } from "../sessions.js";
import { LIMITS_ON_KEY, subagentLimitsFrom } from "../subagent-hints.js";
import { tempDir } from "../test-tmp.js";
import { VIBEDEV_STARTS_ON } from "./defaults.js";

const dir = tempDir("omc-vibedev-switches-");
const path = join(dir, "hints.json");
const stored = () => readFile(path, "utf8");

// Read before the account is known, and in a store of another mount: everything is off.
assert.deepEqual(await readHints(path), {});

startSwitchesOn(path, VIBEDEV_STARTS_ON);

assert.deepEqual(await readHints(join(dir, "other.json")), {});

// Nobody has touched anything.
{
  const hints = await readHints(path);
  const config = Config({});

  assert.deepEqual([...contextDrops(hints)], [], "dsh's context goes along");
  assert.deepEqual(enginePresets(hints).toSorted(), [
    "chat",
    "cordis",
    "minimal",
    "ptc",
    "standard",
  ]);

  for (const mode of enginePresets(hints)) {
    assert.equal(engineOverlay(config, hints, mode).systemPrompt, "dsh", mode);
  }

  assert.equal(engineOverlay(config, hints, "one-of-mine"), config, "a mode someone made");
  assert.equal(spawnModeFor(undefined, hints[KEEPER_OFF] === true, "darwin"), "dsh");
  assert.equal(hints[LIMITS_ON_KEY], true);
  assert.deepEqual(subagentLimitsFrom(hints), { mcp: "inherit", pluginsOff: [], slice: "" });
}

// Off is kept, whichever way a switch says it, and only what was touched is in the file: the rest
// follows whatever a later version starts with.
{
  const after = await updateHints(path, {
    [KEEPER_OFF]: false,
    [LIMITS_ON_KEY]: null,
    costOff: true,
    toString: false,
  });

  assert.equal(after[KEEPER_OFF], false);
  assert.equal(after[LIMITS_ON_KEY], false);
  assert.equal(after.engineOn, true, "the answer has the untouched ones too");
  assert.deepEqual(await readHints(path), after);
  assert.equal(
    await stored(),
    JSON.stringify({ [KEEPER_OFF]: false, [LIMITS_ON_KEY]: false, costOff: true }),
  );
  assert.equal(spawnModeFor(undefined, after[KEEPER_OFF], "darwin"), "keeper");
}

// Back on, and a switch that starts off still leaves no trace.
{
  await updateHints(path, { [KEEPER_OFF]: true, costOff: false });
  assert.equal(await stored(), JSON.stringify({ [KEEPER_OFF]: true, [LIMITS_ON_KEY]: false }));
}

// A hand edit counts as well; a `false` that means nothing is left out, as before.
{
  await writeFile(path, JSON.stringify({ engineOn: false, costOff: false }));

  const hints = await readHints(path);

  assert.equal(hints.engineOn, false);
  assert.equal("costOff" in hints, false);
  assert.equal(hints[KEEPER_OFF], true);
}

console.log("vibedev switches ok");
