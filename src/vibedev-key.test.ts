import { strict as assert } from "node:assert";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { tempDir } from "./test-tmp.js";
import {
  clearVibedevApiKey,
  readVibedevApiKey,
  setVibedevApiKey,
  vibedevApiKeySummary,
} from "./vibedev-key.js";

const file = join(tempDir("omc-vibedev-key-"), "vibedev-api-key.json");

assert.deepEqual(await vibedevApiKeySummary(file), { configured: false });

assert.equal(await readVibedevApiKey(file), undefined);

await setVibedevApiKey("  sk-test-12345678  ", file);

assert.equal(await readVibedevApiKey(file), "sk-test-12345678");

assert.deepEqual(await vibedevApiKeySummary(file), {
  configured: true,
  hint: "sk-…5678",
});

assert.equal((await stat(file)).mode & 0o777, 0o600, "the key file stays owner-only");

await setVibedevApiKey("sk-other-0000", file);

assert.equal(await readVibedevApiKey(file), "sk-other-0000");

await clearVibedevApiKey(file);

assert.equal(await readVibedevApiKey(file), undefined);

assert.deepEqual(await vibedevApiKeySummary(file), { configured: false });
