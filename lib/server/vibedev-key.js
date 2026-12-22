// A user-supplied VibeDev gateway API key (sk-...), kept on this box in its own 0600 file.
// It overrides the signed-in VibeDev account credential for FK Claude, so a particular gateway
// key/channel can be selected for testing without changing the VibeDev account login.
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { isRec, stringOf } from "./decode.js";
import { STATE_DIR, writeJson } from "./state.js";
/** Where the saved key lives: a file of its own, so the boolean/number hints store never sees it. */
export const vibedevKeyFile = () => join(STATE_DIR, "vibedev-api-key.json");
/** Last four characters only: enough to tell two keys apart without echoing the secret. */
export function vibedevKeyHint(key) {
    return key.length > 4 ? `sk-…${key.slice(-4)}` : "…";
}
/** The stored key, or undefined when there is none (or the file cannot be read/parsed). */
export async function readVibedevApiKey(file = vibedevKeyFile()) {
    try {
        const value = JSON.parse(await readFile(file, "utf8"));
        if (!isRec(value)) {
            return undefined;
        }
        const key = stringOf(value.key)?.trim();
        return key === undefined || key === "" ? undefined : key;
    }
    catch {
        return undefined;
    }
}
/** What the Settings UI may display: whether a key is stored and a masked hint, never the key. */
export async function vibedevApiKeySummary(file = vibedevKeyFile()) {
    const key = await readVibedevApiKey(file);
    return key === undefined
        ? { configured: false }
        : { configured: true, hint: vibedevKeyHint(key) };
}
/** Save a replacement key atomically with owner-only permissions. */
export async function setVibedevApiKey(key, file = vibedevKeyFile()) {
    await writeJson(file, { key }, { pretty: true, mode: 0o600 });
}
/** Drop the override and go back to the VibeDev account credential. */
export async function clearVibedevApiKey(file = vibedevKeyFile()) {
    await rm(file, { force: true });
}
//# sourceMappingURL=vibedev-key.js.map