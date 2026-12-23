// The system prompt goes to Claude Code in a file: what is in the file, what stays on the command
// line, and that no prompt can make that line too long for Windows again.
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { overlong, promptsInFiles } from "./prompt-file.js";
import { tempDir } from "./test-tmp.js";

const root = tempDir("omc-prompt-file-");
const dir = join(root, "state", "prompts");
const PROMPT = `  You are "Claude".\r\n中文 “引号” \\path\\ 🙂\t%PATH%\n\n`;
const DAY = 24 * 60 * 60 * 1000;

/** The value after `flag`. */
const after = (args: ReadonlyArray<string>, flag: string): string =>
  args[args.indexOf(flag) + 1] ?? "";

// Both flags, each prompt to the letter, and nothing else is touched.
{
  const args = [
    "-p",
    "--model",
    "claude-opus-5-6",
    "--system-prompt",
    PROMPT,
    "--system-prompt-snapshot",
    "off",
    "--append-system-prompt",
    "more",
    "--tools",
    "",
  ];

  const moved = promptsInFiles(args, dir);
  const file = after(moved, "--system-prompt-file");

  assert.deepEqual(moved, [
    "-p",
    "--model",
    "claude-opus-5-6",
    "--system-prompt-file",
    file,
    "--system-prompt-snapshot",
    "off",
    "--append-system-prompt-file",
    after(moved, "--append-system-prompt-file"),
    "--tools",
    "",
  ]);
  assert.equal(readFileSync(file, "utf8"), PROMPT);
  assert.equal(readFileSync(after(moved, "--append-system-prompt-file"), "utf8"), "more");
  assert.equal(args[4], PROMPT, "the caller's list is its own");

  // One file for one prompt, whoever starts with it, and no half-written ones beside it.
  assert.deepEqual(promptsInFiles(args, dir), moved);
  assert.equal(readdirSync(dir).length, 2);

  if (process.platform !== "win32") {
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
  }
}

// A flag without a prompt is left as it is.
assert.deepEqual(promptsInFiles(["--system-prompt", ""], dir), ["--system-prompt", ""]);

assert.deepEqual(promptsInFiles(["-p", "--system-prompt"], dir), ["-p", "--system-prompt"]);

// A file cut short by a crash is written again.
{
  const file = after(promptsInFiles(["--system-prompt", PROMPT], dir), "--system-prompt-file");

  truncateSync(file, 3);
  promptsInFiles(["--system-prompt", PROMPT], dir);
  assert.equal(readFileSync(file, "utf8"), PROMPT);
}

// A prompt nobody used for a week goes when a new one comes; one still in use stays.
{
  const fileFor = (text: string) =>
    after(promptsInFiles(["--system-prompt", text], dir), "--system-prompt-file");

  const old = new Date(Date.now() - 8 * DAY);
  const spent = fileFor("spent");
  const used = fileFor("used");

  utimesSync(spent, old, old);
  utimesSync(used, old, old);
  fileFor("used");
  fileFor("new");
  assert.equal(existsSync(spent), false);
  assert.equal(existsSync(used), true);
}

// Where nothing can be written, the prompt stays on the command line.
{
  const blocked = join(root, "a-file");

  writeFileSync(blocked, "");

  const args = ["--system-prompt", PROMPT];

  assert.deepEqual(promptsInFiles(args, join(blocked, "prompts")), args);
  chmodSync(blocked, 0o600);
}

// The case it is for. A prompt of 27,000 characters fits on Windows, a longer one does not, and in
// a file its length no longer matters.
{
  const command = String.raw`C:\Users\张三\.vibedev-app\claude-code\2.1.355\claude.exe`;
  const line = (length: number) => ["-p", "--system-prompt", "x".repeat(length)];

  assert.equal(overlong(command, line(27_000), "win32"), false);
  assert.equal(overlong(command, line(31_000), "win32"), true);
  assert.equal(overlong(command, ["-p", "--system-prompt", '"'.repeat(16_000)], "win32"), true);
  assert.equal(overlong(command, line(100_000), "darwin"), false, "only Windows is this short");
  assert.equal(overlong(command, promptsInFiles(line(100_000), dir), "win32"), false);
}

console.log("prompt file ok");
