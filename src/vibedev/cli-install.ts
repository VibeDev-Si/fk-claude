// Puts the pinned Claude Code on a computer that has none of ours: download the official package,
// check it against the checksum this plugin ships, unpack it beside the place it belongs, and move
// it there in one step. A copy that is there is therefore always whole.
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, open, readdir, rename, rm, stat } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { createGunzip } from "node:zlib";
import { isRec, stringOf } from "../decode.js";
import { serverText } from "../locale.js";
import type { ServerKey } from "../locale.js";
import { CLI_RELEASE } from "./cli-release.js";
import type { CliPackage, CliRelease } from "./cli-release.js";

/** Where the package is fetched from, in order: npm's mirror in China, then npm itself. The checksum
 *  makes it the same file from either. */
const SOURCES = ["https://registry.npmmirror.com", "https://registry.npmjs.org"];

/** A download that brings nothing for this long is given up, and the next source tried. */
const STALL_MS = 30_000;

/** What a download folder is called, beside the version folders. */
const DOWNLOAD = ".download-";

/** An abandoned download folder is one older than this: another dsh may still be filling a new one. */
const ABANDONED_MS = 24 * 60 * 60 * 1000;

/** How often, and how long apart, the last step is tried: on Windows a virus scanner holds a new
 *  program open for a moment, and it cannot be moved until it lets go. */
const MOVE = { tries: 20, waitMs: 500 };

/** What a move is refused with while a scanner holds the program, or while a folder is in the way. */
const IN_THE_WAY = new Set(["EPERM", "EACCES", "EBUSY", "ENOTEMPTY", "EEXIST"]);

/** Where an installation stands, as the client shows it. */
export interface CliStatus {
  state: "missing" | "installing" | "ready" | "failed" | "unsupported";
  version: string;
  /** Bytes to download, and how many have arrived. */
  bytes: number;
  received: number;
  /** For a person, when `state` is `failed` or `unsupported`. */
  problem?: string;
}

/** A step that failed for a reason worth its own sentence. */
class InstallError extends Error {
  readonly text: ServerKey;
  readonly code: string;

  /** `text` is the sentence to show, `code` the short reason it names. */
  constructor(text: ServerKey, code: string) {
    super(`${text}: ${code}`);
    this.text = text;
    this.code = code;
  }
}

/** Node's error code, or the error's name when it has none. */
const codeOf = (cause: unknown): string =>
  (isRec(cause) ? stringOf(cause.code) : undefined) ??
  (cause instanceof Error && isRec(cause.cause) ? stringOf(cause.cause.code) : undefined) ??
  (cause instanceof Error ? cause.name : "unknown");

/** The package name's last part for this computer. An app built for Intel Macs runs on Apple's own
 *  chips too and then reports `x64`; Claude Code's Intel build does not run there. */
export function cliPlatform(
  platform: string = process.platform,
  arch: string = process.arch,
  cpu: string = cpus()[0]?.model ?? "",
): string {
  return platform === "darwin" && cpu.includes("Apple") ? "darwin-arm64" : `${platform}-${arch}`;
}

/** Fetch `url` into `file`, telling `progress` of every piece. Resolves with the file's checksum in
 *  npm's spelling; rejects on an answer other than 200 and on a download that stalls. */
async function download(
  url: string,
  file: string,
  progress: (bytes: number) => void,
): Promise<string> {
  const hash = createHash("sha512");
  const stop = new AbortController();

  const stalled = setTimeout(
    () => stop.abort(new InstallError("cliInstallNetwork", "ETIMEDOUT")),
    STALL_MS,
  );

  let out: FileHandle | undefined;

  try {
    const reply = await fetch(url, { signal: stop.signal });

    if (!reply.ok || !reply.body) {
      throw new InstallError("cliInstallNetwork", `HTTP ${reply.status}`);
    }

    const reader = reply.body.getReader();

    out = await open(file, "w");

    for (let piece = await reader.read(); !piece.done; piece = await reader.read()) {
      stalled.refresh();
      hash.update(piece.value);
      await out.appendFile(piece.value);
      progress(piece.value.length);
    }
  } finally {
    clearTimeout(stalled);
    await out?.close();
  }

  return `sha512-${hash.digest("base64")}`;
}

/** The text of a tar header field: it ends at the first zero byte. */
const fieldOf = (header: Buffer, from: number, to: number): string => {
  const field = header.subarray(from, to);
  const end = field.indexOf(0);

  return field.subarray(0, end === -1 ? field.length : end).toString("utf8");
};

/** One tar block; a header takes one, and every file is filled up to the next. */
const BLOCK = 512;

/** What a tar header says of the file after it, or undefined for the empty blocks at the end. An
 *  npm package holds plain files under `package/`; anything else is refused. */
function entryOf(header: Buffer): { path: Array<string>; size: number; runs: boolean } | undefined {
  if (header.every((byte) => byte === 0)) {
    return undefined;
  }

  const [top, ...path] = fieldOf(header, 0, 100).split("/");
  const kind = fieldOf(header, 156, 157);
  const plain = kind === "" || kind === "0";

  if (!plain || top !== "package" || path.length === 0 || path.includes("..")) {
    throw new InstallError("cliInstallChecksum", "TAR");
  }

  return {
    path,
    size: Number.parseInt(fieldOf(header, 124, 136).trim(), 8) || 0,
    runs: (Number.parseInt(fieldOf(header, 100, 108).trim(), 8) & 0o111) !== 0,
  };
}

/** Unpack an npm package's files into the new folder `into`, streaming: the program alone is over
 *  300 MB. */
async function unpack(archive: string, into: string): Promise<void> {
  await pipeline(
    createReadStream(archive),
    createGunzip(),
    async (source: AsyncIterable<Uint8Array>) => {
      let rest = Buffer.alloc(0);
      let file: FileHandle | undefined;
      // Bytes still to come for `file`, then to skip up to the next header.
      let left = 0;
      let filler = 0;

      try {
        for await (const chunk of source) {
          rest = Buffer.concat([rest, chunk]);

          while (rest.length > 0) {
            if (left > 0) {
              const part = rest.subarray(0, left);

              await file?.appendFile(part);
              left -= part.length;
              rest = rest.subarray(part.length);
              continue;
            }

            if (filler > 0) {
              const skipped = Math.min(filler, rest.length);

              filler -= skipped;
              rest = rest.subarray(skipped);
              continue;
            }

            if (rest.length < BLOCK) {
              break;
            }

            const entry = entryOf(rest.subarray(0, BLOCK));

            rest = rest.subarray(BLOCK);

            if (entry !== undefined) {
              const target = join(into, ...entry.path);

              await file?.close();
              await mkdir(dirname(target), { recursive: true });
              file = await open(target, "wx", entry.runs ? 0o755 : 0o644);
              left = entry.size;
              filler = (BLOCK - (entry.size % BLOCK)) % BLOCK;
            }
          }
        }
      } finally {
        await file?.close();
      }

      if (left > 0) {
        throw new InstallError("cliInstallChecksum", "EOF");
      }
    },
  );
}

/** Move the finished folder to where `program` belongs, waiting out a virus scanner. A program
 *  already there is another dsh's finished copy of the same files; a folder without it is what a
 *  scanner left of an earlier copy, and makes room. */
async function settle(from: string, program: string): Promise<void> {
  const to = dirname(program);

  for (let i = 1; ; i += 1) {
    try {
      await rename(from, to);

      return;
    } catch (error) {
      if (existsSync(program)) {
        return;
      }

      if (i === MOVE.tries || !IN_THE_WAY.has(codeOf(error))) {
        throw error;
      }

      await rm(to, { recursive: true, force: true }).catch(() => {});
      await sleep(MOVE.waitMs);
    }
  }
}

/** Order version folders newest first. */
const newestFirst = (a: string, b: string): number =>
  b.localeCompare(a, undefined, { numeric: true });

/** What the installer takes besides its folder; the defaults are the real ones. */
interface InstallOptions {
  release?: CliRelease;
  platform?: string;
  sources?: ReadonlyArray<string>;
}

/** FK Claude's own copy of Claude Code under `root`: where it is, whether it is there, and putting
 *  it there. */
export class ClaudeProgram {
  /** The program's path, whether or not it is there yet. */
  readonly path: string;
  private readonly root: string;
  private readonly release: CliRelease;
  private readonly platform: string;
  private readonly sources: ReadonlyArray<string>;
  private running: Promise<void> | undefined;
  private received = 0;
  private problem: string | undefined;

  /** Name the program under `root`; nothing is fetched before `install`. */
  constructor(
    root: string,
    { release = CLI_RELEASE, platform = cliPlatform(), sources = SOURCES }: InstallOptions = {},
  ) {
    this.root = root;
    this.release = release;
    this.platform = platform;
    this.sources = sources;
    this.path = join(root, release.version, platform.startsWith("win32") ? "claude.exe" : "claude");
  }

  /** Where the installation stands now. */
  status(): CliStatus {
    const found = this.release.packages[this.platform];

    const base = {
      version: this.release.version,
      bytes: found?.bytes ?? 0,
      received: this.received,
    };

    if (this.running !== undefined) {
      return { ...base, state: "installing" };
    }

    if (existsSync(this.path)) {
      return { ...base, state: "ready" };
    }

    if (found === undefined) {
      const problem = serverText("cliInstallUnsupported", { platform: this.platform });

      return { ...base, state: "unsupported", problem };
    }

    return this.problem === undefined
      ? { ...base, state: "missing" }
      : { ...base, state: "failed", problem: this.problem };
  }

  /** Install it, or join the installation already running. Never rejects: `status` says how it
   *  ended. */
  install(): Promise<void> {
    const wanted = this.release.packages[this.platform];

    if (wanted === undefined || existsSync(this.path)) {
      return Promise.resolve();
    }

    this.running ??= this.attempt(wanted).finally(() => {
      this.running = undefined;
    });

    return this.running;
  }

  /** One installation, with what went wrong kept in the words a person reads. */
  private async attempt(wanted: CliPackage): Promise<void> {
    try {
      await this.fetchAndSettle(wanted);
      this.problem = undefined;
    } catch (error) {
      this.problem =
        error instanceof InstallError
          ? serverText(error.text, { code: error.code })
          : serverText("cliInstallDisk", { code: codeOf(error), dir: this.root });
    }
  }

  /** The whole installation, in a folder of its own that is gone afterwards. */
  private async fetchAndSettle(wanted: CliPackage): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: 0o700 });

    const work = await mkdtemp(join(this.root, DOWNLOAD));

    try {
      const archive = join(work, "package.tgz");
      const unpacked = join(work, "package");

      await this.fetchPackage(archive, wanted);
      await mkdir(unpacked);
      await unpack(archive, unpacked);
      await settle(unpacked, this.path);
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => {});
    }

    await this.tidy().catch(() => {});
  }

  /** Download the package into `archive` from the first source that hands over the official file. */
  private async fetchPackage(archive: string, wanted: CliPackage): Promise<void> {
    const { version } = this.release;
    const name = `claude-code-${this.platform}`;
    let failure = new InstallError("cliInstallNetwork", "unknown");

    for (const source of this.sources) {
      this.received = 0;

      try {
        const url = `${source}/@anthropic-ai/${name}/-/${name}-${version}.tgz`;

        const got = await download(url, archive, (bytes) => {
          this.received += bytes;
        });

        if (got === wanted.integrity) {
          return;
        }

        failure = new InstallError("cliInstallChecksum", "SHA512");
      } catch (error) {
        // A full disk fails every source alike; a source that is down, only itself.
        if (["ENOSPC", "EACCES", "EPERM", "EROFS", "EDQUOT"].includes(codeOf(error))) {
          throw error;
        }

        failure =
          error instanceof InstallError
            ? error
            : new InstallError("cliInstallNetwork", codeOf(error));
      }
    }

    throw failure;
  }

  /** Remove what nobody needs: abandoned downloads, and every other version but the newest, which
   *  a Claude process started before the plugin was updated may still be running. */
  private async tidy(): Promise<void> {
    const names = await readdir(this.root);

    const spent = new Set(
      names
        .filter((name) => /^\d+\.\d+\.\d+$/.test(name) && name !== this.release.version)
        .toSorted(newestFirst)
        .slice(1),
    );

    for (const name of names) {
      const dir = join(this.root, name);

      const abandoned =
        name.startsWith(DOWNLOAD) && Date.now() - (await stat(dir)).mtimeMs > ABANDONED_MS;

      if (abandoned || spent.has(name)) {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }
}

/** The programs of this process by their folder. */
const programs = new Map<string, ClaudeProgram>();

/** The program under `root`. One per folder, so a mount made again shows the installation the one
 *  before it started. */
export function claudeProgram(root: string): ClaudeProgram {
  const program = programs.get(root) ?? new ClaudeProgram(root);

  programs.set(root, program);

  return program;
}
