// How the Settings switches start on the VibeDev account. Everywhere else they start as
// dsh-oh-my-claude has them, which is off for all of these.
import { ENGINE_ON_KEY, ENGINE_PRESET_PREFIX } from "../adapter/engine-mode.js";
import { KEEPER_OFF } from "../adapter/spawn-mode.js";
import { MASTER_KEY } from "../context-sources.js";
import { LIMITS_ON_KEY } from "../subagent-hints.js";
/** The modes VibeDev comes with, by preset id. A mode someone made is theirs to tick. */
const MODES = ["standard", "chat", "ptc", "minimal", "cordis"];
/**
 * The hints that start on. Claude is the model behind VibeDev's own prompt, tools and context in
 * every mode, and closes with the app. "Lighter subagents" is on as well; it changes nothing until
 * something is picked under it.
 */
export const VIBEDEV_STARTS_ON = new Set([
    MASTER_KEY,
    ENGINE_ON_KEY,
    ...MODES.map((id) => ENGINE_PRESET_PREFIX + id),
    KEEPER_OFF,
    LIMITS_ON_KEY,
]);
//# sourceMappingURL=defaults.js.map