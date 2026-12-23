import type { ClaudeProgram } from "./cli-install.js";
import { PriceBook } from "./prices.js";
import type { RelayAddress, RelayUpstream } from "./relay.js";
import type { SessionIds } from "./session-ids.js";
/**
 * The compaction window FK Claude's own settings start with: the whole window of the models that
 * have a million tokens. Claude Code compacts those at 400,000 when nothing says otherwise. A model
 * with a smaller window is capped at its own by Claude Code, and a window someone sets for a model
 * outranks this one.
 */
export declare const FULL_WINDOW = 1000000;
/** The compaction windows a settings file names: one for every model, and one for a model, which
 *  outranks it. `auto` is the window Claude Code picks for the model. */
export interface CompactWindows {
    autoCompactWindow?: CompactWindow;
    modelSettings?: Record<string, {
        autoCompactWindow: CompactWindow;
    }>;
}
type CompactWindow = number | "auto";
/**
 * The folder all of this lives in, `claude-code` in the app's own data folder
 * (`~/.vibedev-app/claude-code`). `profile` is what the app tells its plugins about itself. Never
 * the real folder in a test run, whatever the shell that started it exports.
 */
export declare function claudeRoot(profile: {
    readonly home?: string;
} | undefined, env?: NodeJS.ProcessEnv): string;
/** Whether FK Claude on this computer runs on the VibeDev account. */
export declare const onVibedevAccount: () => boolean;
/** The host whose config folder `dir` is, or undefined for a Claude Code of the person's own. What
 *  works from a config folder alone (a settings route, a short `claude` call) asks this. */
export declare const vibedevHostAt: (dir: string | undefined) => VibedevHost | undefined;
/** The program, the folders, the relay and the environment of the mount that runs on the VibeDev
 *  account. */
export declare class VibedevHost {
    /** Claude Code's config dir here: settings, transcripts, plugins and skills of FK Claude alone. */
    readonly configDir: string;
    /** FK Claude's own copy of Claude Code, whether or not it is installed yet. */
    readonly program: ClaudeProgram;
    /** What the gateway charges, for the cost readout. */
    readonly prices: PriceBook;
    /** The session ids its conversations go by. */
    readonly ids: SessionIds;
    private readonly root;
    private upstream;
    private opening;
    private relay;
    /** Name the folders under `root` (`claudeRoot`); nothing is made before `connect`. */
    constructor(root: string);
    /** Give the relay its account and start it, without waiting: a Claude process kept alive across
     *  a dsh restart is already trying the old address again. */
    connect(upstream: RelayUpstream): void;
    /** The relay's address, once it listens and the config folder is there. A start that failed is
     *  tried again by the next caller. */
    ready(): Promise<RelayAddress>;
    /** Make the folders, the first settings and the relay. */
    private open;
    /**
     * The compaction windows this folder's settings name, for a Claude that is started without any
     * settings file (`isolate`, which engine mode sets): this file is left out with the rest, and it
     * would compact at 400,000 again. Undefined when they name none.
     */
    windows(): Promise<CompactWindows | undefined>;
    /**
     * What a Claude process gets on top of dsh's environment `base`; an empty value removes a name.
     * Everything the person set for their own Claude Code goes, so neither their login nor their
     * address nor their config folder can reach this process. Throws before the relay is up: a Claude
     * without its address would look for a login of its own.
     */
    childEnv(base?: NodeJS.ProcessEnv): Record<string, string>;
    /** The whole environment of a short `claude` call on this folder: a plugin installed, an MCP
     *  server added. It asks no model, so it does not wait for the relay. */
    cliEnv(base?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
    /** Where Claude Code sends its requests and what it shows there; nothing before the relay is up. */
    private address;
    /** What keeps the person's own Claude Code out of a process, and the process on this folder. */
    private isolation;
    /**
     * Put the transcript of a dsh session's conversation under the id it goes by here (`SessionIds`),
     * from wherever it was: in this folder under an earlier id, or in `from` among the person's own
     * sessions, when it was begun in their Claude Code or with dsh-oh-my-claude. Theirs is copied and
     * stays as it was; one in this folder is set aside under another name. `project` is the
     * workspace's folder name. A conversation that already has its transcript, or none anywhere, is
     * left.
     */
    importTranscript(project: string, sessionId: string, from?: string): Promise<void>;
}
export {};
