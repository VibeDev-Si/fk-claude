// Claude Code's system prompt, handed over in a file. On the command line it is by far the longest
// argument, and Windows takes 32,767 characters for a whole command line: with a few plugins more
// than the app ships, dsh's prompt went past that and no session could start (`spawn ENAMETOOLONG`,
// Windows 11, 2026-12-23).
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

/** Each flag that carries a prompt, and its twin that names a file. Claude Code's `--help` lists
 *  the twins only in passing (`--system-prompt[-file]`), so the flag probe does not see them. */
const FILE_FLAGS = new Map([
  ["--system-prompt", "--system-prompt-file"],
  ["--append-system-prompt", "--append-system-prompt-file"],
]);

/** What Windows takes for one command line, less room for the runner dsh puts in front of it. */
const WINDOWS_LINE = 32_767 - 2048;

/** A prompt nobody has started a Claude with for this long is removed. Claude Code reads the file
 *  once, before its first request, so none of them is still needed. */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/** The most characters `arg` takes on a Windows command line, quotes and escapes included. */
const quoted = (arg: string): number => arg.length + (arg.match(/["\\]/g)?.length ?? 0) + 3;

/** Whether Windows would refuse this command line for its length. */
export const overlong = (
  command: string,
  args: ReadonlyArray<string>,
  platform: string = process.platform,
): boolean =>
  platform === "win32" && [command, ...args].reduce((n, arg) => n + quoted(arg), 0) > WINDOWS_LINE;

/** Remove the prompts in `dir` that have not been used for `KEEP_MS`. */
function tidy(dir: string): void {
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);

    try {
      if (Date.now() - statSync(file).mtimeMs > KEEP_MS) {
        rmSync(file);
      }
    } catch {
      // Another dsh removed it first, or a scanner holds it: the next new prompt tries again.
    }
  }
}

/** The file in `dir` that holds `text`, written if it is not there. Named by its content, so
 *  sessions with the same prompt share one, and none ever changes under a Claude reading it. */
function fileOf(text: string, dir: string): string {
  const file = join(dir, `${createHash("sha256").update(text).digest("hex").slice(0, 32)}.txt`);

  if (
    statSync(file, { throwIfNoEntry: false })?.size === Buffer.byteLength(text) // whole
  ) {
    const now = new Date();

    utimesSync(file, now, now);

    return file;
  }

  // The prompt can hold what the person told dsh about themselves: theirs alone.
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  tidy(dir);

  const part = `${file}.${process.pid}`;

  writeFileSync(part, text, { mode: 0o600 });
  renameSync(part, file);

  return file;
}

/**
 * `args` with every system prompt moved into a file in `dir` and its flag naming that file. A
 * prompt that cannot be written stays where it was: anywhere but on Windows it fits there too.
 */
export function promptsInFiles(args: ReadonlyArray<string>, dir: string): Array<string> {
  const out: Array<string> = [];

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    const flag = FILE_FLAGS.get(arg);
    const text = args[i + 1];

    if (flag === undefined || !text) {
      out.push(arg);
      continue;
    }

    i += 1;

    try {
      out.push(flag, fileOf(text, dir));
    } catch {
      out.push(arg, text);
    }
  }

  return out;
}
