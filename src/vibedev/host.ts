// What FK Claude runs with on a VibeDev account, kept apart from any Claude Code of the person's
// own: its own program, its own config folder, its own environment and the relay to the gateway.
// Nothing here writes to `~/.claude`.
import { randomUUID } from "node:crypto";
import { constants, existsSync } from "node:fs";
import { cp, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { claudeSessionId } from "../adapter/transcript-watch.js";
import { isJsonValue, isRec, numberValue } from "../decode.js";
import type { JsonValue } from "../dsh.js";
import { CHILD_ENV, childEnv, SECURE_STORAGE_ENV } from "../process.js";
import { CLAUDE_HOME, isTestRun, STATE_DIR } from "../state.js";
import { transcriptUnderId } from "../transcript.js";
import { claudeProgram } from "./cli-install.js";
import type { ClaudeProgram } from "./cli-install.js";
import { PriceBook } from "./prices.js";
import { startRelay } from "./relay.js";
import type { RelayAddress, RelayUpstream } from "./relay.js";
import { sessionIdsAt } from "./session-ids.js";
import type { SessionIds } from "./session-ids.js";

/**
 * The compaction window FK Claude's own settings start with: the whole window of the models that
 * have a million tokens. Claude Code compacts those at 400,000 when nothing says otherwise. A model
 * with a smaller window is capped at its own by Claude Code, and a window someone sets for a model
 * outranks this one.
 */
export const FULL_WINDOW = 1_000_000;

/** What FK Claude's `settings.json` holds before anyone changes a setting. Before it reads a web
 *  page, Claude Code asks `api.anthropic.com` itself whether the site is on a blocklist, and reads
 *  nothing when that cannot be reached, as from mainland China; so it does not ask. */
const FIRST_SETTINGS = { autoCompactWindow: FULL_WINDOW, skipWebFetchPreflight: true };

/** The compaction windows a settings file names: one for every model, and one for a model, which
 *  outranks it. `auto` is the window Claude Code picks for the model. */
export interface CompactWindows {
  autoCompactWindow?: CompactWindow;
  modelSettings?: Record<string, { autoCompactWindow: CompactWindow }>;
}

type CompactWindow = number | "auto";

/** The window an entry of a settings file names, or undefined for one that names none. */
function windowIn(entry: JsonValue): CompactWindow | undefined {
  const window = isRec(entry) ? entry.autoCompactWindow : undefined;

  return window === "auto" ? window : numberValue(window);
}

/** A variable that belongs to the person's own Claude Code: a login, an address, a model. */
const THEIR_CLAUDE = /^(?:ANTHROPIC|CLAUDE)/i;

/** The one of those that names a program on this computer, which FK Claude needs on Windows too. */
const GIT_BASH = "CLAUDE_CODE_GIT_BASH_PATH";

/** The addresses that must never go through a proxy: the relay's. */
const LOOPBACK = ["127.0.0.1", "localhost"];

/**
 * The folder all of this lives in, `claude-code` in the app's own data folder
 * (`~/.vibedev-app/claude-code`). `profile` is what the app tells its plugins about itself. Never
 * the real folder in a test run, whatever the shell that started it exports.
 */
export function claudeRoot(
  profile: { readonly home?: string } | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const home = profile?.home || (isTestRun() ? "" : env.DSH_HOME) || STATE_DIR;

  return join(home, "claude-code");
}

/** `NO_PROXY` with the relay's address on it, or undefined when no proxy is set. Without it Claude
 *  Code sends its requests for this computer to the proxy, which cannot reach them. */
function noProxy(env: NodeJS.ProcessEnv): string | undefined {
  if (!Object.keys(env).some((name) => /^(?:https?|all)_proxy$/i.test(name) && env[name])) {
    return undefined;
  }

  const listed = (env.NO_PROXY ?? env.no_proxy ?? "").split(",").map((entry) => entry.trim());

  return [...new Set([...listed.filter(Boolean), ...LOOPBACK])].join(",");
}

/** Every host of this process by its config folder; a mount made again takes its folder over. */
const hosts = new Map<string, VibedevHost>();

/** Whether FK Claude on this computer runs on the VibeDev account. */
export const onVibedevAccount = (): boolean => hosts.size > 0;

/** The host whose config folder `dir` is, or undefined for a Claude Code of the person's own. What
 *  works from a config folder alone (a settings route, a short `claude` call) asks this. */
export const vibedevHostAt = (dir: string | undefined): VibedevHost | undefined =>
  dir === undefined ? undefined : hosts.get(dir);

/** The program, the folders, the relay and the environment of the mount that runs on the VibeDev
 *  account. */
export class VibedevHost {
  /** Claude Code's config dir here: settings, transcripts, plugins and skills of FK Claude alone. */
  readonly configDir: string;
  /** FK Claude's own copy of Claude Code, whether or not it is installed yet. */
  readonly program: ClaudeProgram;
  /** What the gateway charges, for the cost readout. */
  readonly prices = new PriceBook();
  /** The session ids its conversations go by. */
  readonly ids: SessionIds;
  private readonly root: string;
  private upstream: RelayUpstream | undefined;
  private opening: Promise<RelayAddress> | undefined;
  private relay: RelayAddress | undefined;

  /** Name the folders under `root` (`claudeRoot`); nothing is made before `connect`. */
  constructor(root: string) {
    this.root = root;
    this.configDir = join(root, "config");
    this.ids = sessionIdsAt(this.configDir);
    this.program = claudeProgram(root);
    hosts.set(this.configDir, this);
  }

  /** Give the relay its account and start it, without waiting: a Claude process kept alive across
   *  a dsh restart is already trying the old address again. */
  connect(upstream: RelayUpstream): void {
    this.upstream = upstream;
    this.ready().catch((cause: unknown) => upstream.log("warn", `relay: ${String(cause)}`));
  }

  /** The relay's address, once it listens and the config folder is there. A start that failed is
   *  tried again by the next caller. */
  ready(): Promise<RelayAddress> {
    this.opening ??= this.open().catch((cause: unknown) => {
      this.opening = undefined;
      throw cause;
    });

    return this.opening;
  }

  /** Make the folders, the first settings and the relay. */
  private async open(): Promise<RelayAddress> {
    if (this.upstream === undefined) {
      throw new Error("FK Claude's relay has no account to ask yet");
    }

    // Transcripts and the relay's local value are this user's alone.
    await mkdir(this.configDir, { recursive: true, mode: 0o700 });
    // `wx`: only when there is no such file, so a changed setting is never put back.
    await writeFile(
      join(this.configDir, "settings.json"),
      `${JSON.stringify(FIRST_SETTINGS, null, 2)}\n`,
      { flag: "wx" },
    ).catch(() => {});

    this.relay = await startRelay(join(this.root, "relay.json"), this.upstream);

    return this.relay;
  }

  /**
   * The compaction windows this folder's settings name, for a Claude that is started without any
   * settings file (`isolate`, which engine mode sets): this file is left out with the rest, and it
   * would compact at 400,000 again. Undefined when they name none.
   */
  async windows(): Promise<CompactWindows | undefined> {
    let parsed: unknown;

    try {
      parsed = JSON.parse(await readFile(join(this.configDir, "settings.json"), "utf8"));
    } catch {
      return undefined; // no file yet, or one that Claude Code cannot read either
    }

    const settings = isJsonValue(parsed) ? parsed : null;
    const found: CompactWindows = {};
    const every = windowIn(settings);
    const models = isRec(settings) && isRec(settings.modelSettings) ? settings.modelSettings : {};

    if (every !== undefined) {
      found.autoCompactWindow = every;
    }

    for (const [model, entry] of Object.entries(models)) {
      const own = windowIn(entry);

      if (own !== undefined) {
        found.modelSettings = { ...found.modelSettings, [model]: { autoCompactWindow: own } };
      }
    }

    return Object.keys(found).length === 0 ? undefined : found;
  }

  /**
   * What a Claude process gets on top of dsh's environment `base`; an empty value removes a name.
   * Everything the person set for their own Claude Code goes, so neither their login nor their
   * address nor their config folder can reach this process. Throws before the relay is up: a Claude
   * without its address would look for a login of its own.
   */
  childEnv(base: NodeJS.ProcessEnv = process.env): Record<string, string> {
    if (this.relay === undefined) {
      throw new Error("FK Claude's relay is not running yet");
    }

    return { ...this.isolation(base), ...this.address() };
  }

  /** The whole environment of a short `claude` call on this folder: a plugin installed, an MCP
   *  server added. It asks no model, so it does not wait for the relay. */
  cliEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    return childEnv(base, { ...this.isolation(base), ...this.address() });
  }

  /** Where Claude Code sends its requests and what it shows there; nothing before the relay is up. */
  private address(): Record<string, string> {
    return this.relay === undefined
      ? {}
      : { ANTHROPIC_BASE_URL: this.relay.baseUrl, ANTHROPIC_AUTH_TOKEN: this.relay.key };
  }

  /** What keeps the person's own Claude Code out of a process, and the process on this folder. */
  private isolation(base: NodeJS.ProcessEnv): Record<string, string> {
    const env: Record<string, string> = {};

    for (const name of Object.keys(base)) {
      if (THEIR_CLAUDE.test(name) && name !== GIT_BASH && !(name in CHILD_ENV)) {
        env[name] = "";
      }
    }

    // The empty string means "the default login" for this one, so it is pointed here instead.
    if (base[SECURE_STORAGE_ENV] !== undefined) {
      env[SECURE_STORAGE_ENV] = this.configDir;
    }

    const direct = noProxy(base);

    if (direct !== undefined) {
      env.NO_PROXY = direct;
      env.no_proxy = direct;
    }

    env.CLAUDE_CONFIG_DIR = this.configDir;
    // The address and the login come from the program that started Claude Code, and no settings
    // file, a workspace's own among them, may name others.
    env.CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST = "1";
    // This copy is replaced with the plugin, and talks to nobody but the relay.
    env.DISABLE_UPDATES = "1";
    env.DISABLE_TELEMETRY = "1";
    env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
    // Its checkup takes the person's own Claude Code for a leftover of this one, and its advice is
    // to uninstall that; the `/doctor` command would offer to do it.
    env.DISABLE_INSTALLATION_CHECKS = "1";
    env.DISABLE_DOCTOR_COMMAND = "1";

    return env;
  }

  /**
   * Put the transcript of a dsh session's conversation under the id it goes by here (`SessionIds`),
   * from wherever it was: in this folder under an earlier id, or in `from` among the person's own
   * sessions, when it was begun in their Claude Code or with dsh-oh-my-claude. Theirs is copied and
   * stays as it was; one in this folder is set aside under another name. `project` is the
   * workspace's folder name. A conversation that already has its transcript, or none anywhere, is
   * left.
   */
  async importTranscript(project: string, sessionId: string, from = CLAUDE_HOME): Promise<void> {
    const [id = "", ...earlier] = this.ids.of(sessionId);
    const ours = join(this.configDir, "projects", project);
    const target = join(ours, `${id}.jsonl`);

    if (existsSync(target)) {
      return;
    }

    // The newest first: a copy that was left behind lacks what was said since.
    const outside = [sessionId, claudeSessionId(sessionId)];

    const held = [
      ...[...earlier, ...outside].map((old) => ({ home: this.configDir, old })),
      ...outside.map((old) => ({ home: from, old })),
    ].find(({ home, old }) => existsSync(join(home, "projects", project, `${old}.jsonl`)));

    if (held === undefined) {
      return;
    }

    const { home, old } = held;
    const theirs = join(home, "projects", project);

    await mkdir(ours, { recursive: true });

    const mode = constants.COPYFILE_FICLONE;

    // What the transcript refers to: its subagents' transcripts and large results, and the file
    // copies a rewind puts back. The transcript itself is last and appears whole: it is what says
    // that the conversation is here.
    for (const [source, copy] of [
      [join(theirs, old), join(ours, id)],
      [join(home, "file-history", old), join(this.configDir, "file-history", id)],
    ] as const) {
      if (existsSync(source)) {
        await cp(source, copy, { recursive: true, mode });
      }
    }

    const text = await readFile(join(theirs, `${old}.jsonl`), "utf8");
    const temp = `${target}.${randomUUID()}`;

    await writeFile(temp, transcriptUnderId(text, old, id), { mode: 0o600 });
    await rename(temp, target);

    // An FK Claude before 0.1.4, gone back to, would find the earlier file and go on without what is
    // said from now on; without one it writes dsh's log as a transcript. What else is under the old
    // id stays where it is: the conversation names those files by their paths.
    if (home === this.configDir) {
      const past = join(theirs, `${old}.jsonl`);

      await rename(past, `${past}.replaced-${Date.now()}`).catch(() => {});
    }
  }
}
