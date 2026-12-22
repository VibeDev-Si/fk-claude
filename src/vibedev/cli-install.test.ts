import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { tempDir } from "../test-tmp.js";
import { ClaudeProgram, cliPlatform } from "./cli-install.js";
import { CLI_RELEASE } from "./cli-release.js";
import type { CliRelease } from "./cli-release.js";

/** One file of a tar archive, as npm writes them. */
function tarFile(path: string, body: Buffer, { mode = "0000644", kind = "0" } = {}): Buffer {
  const header = Buffer.alloc(512);

  header.write(path, 0);
  header.write(`${mode}\0`, 100);
  header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
  header.write(kind, 156);
  header.write("ustar", 257);

  return Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}

const pack = (...files: Array<Buffer>) => gzipSync(Buffer.concat([...files, Buffer.alloc(1024)]));

const integrityOf = (body: Buffer) =>
  `sha512-${createHash("sha512").update(body).digest("base64")}`;

// Larger than one read, not a multiple of a tar block, and not compressible into one.
const PROGRAM = Buffer.concat(
  Array.from({ length: 5000 }, (_, i) => createHash("sha512").update(String(i)).digest()),
).subarray(1);

const good = pack(
  tarFile("package/LICENSE.md", Buffer.from("license")),
  tarFile("package/empty", Buffer.alloc(0)),
  tarFile("package/claude", PROGRAM, { mode: "0000755" }),
  tarFile("package/package.json", Buffer.from("{}")),
);

const releaseOf = (body: Buffer): CliRelease => ({
  version: "9.9.9",
  packages: { "darwin-arm64": { integrity: integrityOf(body), bytes: body.length } },
});

const asked: Array<string> = [];
let serve: (url: string, res: ServerResponse) => void = (_url, res) => res.end(good);

const registry = createServer((req, res) => {
  asked.push(req.url ?? "");
  serve(req.url ?? "", res);
});

await new Promise<void>((resolve) => {
  registry.listen(0, "127.0.0.1", resolve);
});

const address = registry.address();

assert.ok(address !== null && typeof address === "object");

const HOST = `http://127.0.0.1:${address.port}`;
const MIRROR = `${HOST}/mirror`;
const NPM = `${HOST}/npm`;

const programIn = (root: string, release = releaseOf(good)) =>
  new ClaudeProgram(root, { release, platform: "darwin-arm64", sources: [MIRROR, NPM] });

/** The folder names under `root`, hidden ones included. */
const listing = (root: string) => readdirSync(root).toSorted();

{
  const root = join(tempDir("omc-cli-"), "claude-code");
  const program = programIn(root);

  assert.equal(program.path, join(root, "9.9.9", "claude"));
  assert.deepEqual(program.status(), {
    state: "missing",
    version: "9.9.9",
    bytes: good.length,
    received: 0,
  });

  const running = program.install();

  assert.equal(program.status().state, "installing");
  assert.equal(program.install(), running, "a second click joins the first");
  await running;

  assert.deepEqual(asked, [
    "/mirror/@anthropic-ai/claude-code-darwin-arm64/-/claude-code-darwin-arm64-9.9.9.tgz",
  ]);
  assert.equal(program.status().state, "ready");
  assert.equal(program.status().received, good.length);
  assert.deepEqual(readFileSync(program.path), PROGRAM);
  assert.ok(statSync(program.path).mode & 0o100, "it can be run");
  assert.deepEqual(listing(join(root, "9.9.9")), ["LICENSE.md", "claude", "empty", "package.json"]);
  assert.deepEqual(listing(root), ["9.9.9"], "the download is gone");

  await program.install();
  assert.equal(asked.length, 1, "nothing is fetched twice");
}

{
  // The mirror hands over another file, or none: npm itself is asked, and nothing of the first stays.
  for (const broken of [
    (res: ServerResponse) => res.end("something else"),
    (res: ServerResponse) => {
      res.writeHead(404);
      res.end();
    },
    (res: ServerResponse) => {
      res.writeHead(200, { "content-length": "100000" });
      res.write("half");
      setTimeout(() => res.destroy(), 20);
    },
  ]) {
    const program = programIn(tempDir("omc-cli-"));

    serve = (url, res) => {
      if (url.startsWith("/mirror/")) {
        broken(res);
      } else {
        res.end(good);
      }
    };

    await program.install();
    assert.equal(program.status().state, "ready");
    assert.deepEqual(readFileSync(program.path), PROGRAM);
  }
}

{
  // Neither source has the official file: said in words, and the next try starts over.
  const root = tempDir("omc-cli-");
  const program = programIn(root);

  serve = (_url, res) => res.end("something else");
  await program.install();

  assert.equal(program.status().state, "failed");
  assert.match(program.status().problem ?? "", /not the official one/);
  assert.deepEqual(listing(root), [], "nothing that failed the check is left");

  serve = (_url, res) => res.end(good);
  await program.install();
  assert.equal(program.status().state, "ready");
}

{
  // An archive that would write outside its folder is refused, even with the right checksum.
  for (const bad of [
    pack(tarFile("package/../../escaped", Buffer.from("x"))),
    pack(tarFile("elsewhere/claude", Buffer.from("x"))),
    pack(tarFile("package/claude", Buffer.alloc(0), { kind: "2" })),
    gzipSync(tarFile("package/claude", PROGRAM).subarray(0, 4096)),
  ]) {
    const root = tempDir("omc-cli-");
    const program = programIn(root, releaseOf(bad));

    serve = (_url, res) => res.end(bad);
    await program.install();
    assert.equal(program.status().state, "failed");
    assert.ok(!existsSync(program.path));
    assert.deepEqual(listing(root), []);
  }

  serve = (_url, res) => res.end(good);
}

{
  // A virus scanner took the program and left the rest of its folder: it is put back.
  const program = programIn(tempDir("omc-cli-"));

  await program.install();
  rmSync(program.path);
  assert.equal(program.status().state, "missing");

  await program.install();
  assert.equal(program.status().state, "ready");
  assert.deepEqual(readFileSync(program.path), PROGRAM);
}

{
  // After an update: the version before this one stays for a Claude still running it, older ones and
  // abandoned downloads go, and what is not a version is left alone.
  const root = tempDir("omc-cli-");
  const old = new Date(Date.now() - 48 * 60 * 60 * 1000);

  for (const name of ["9.9.8", "9.9.10", "9.8.0", ".download-old", ".download-new", "config"]) {
    mkdirSync(join(root, name));
  }

  utimesSync(join(root, ".download-old"), old, old);
  await programIn(root).install();
  assert.deepEqual(listing(root), [".download-new", "9.9.10", "9.9.9", "config"].toSorted());
}

{
  const nowhere = new ClaudeProgram(tempDir("omc-cli-"), { platform: "sunos-x64" });

  assert.equal(nowhere.status().state, "unsupported");
  assert.match(nowhere.status().problem ?? "", /sunos-x64/);
  await nowhere.install();
  assert.equal(nowhere.status().state, "unsupported");

  assert.equal(cliPlatform("darwin", "arm64", "Apple M3"), "darwin-arm64");
  assert.equal(cliPlatform("darwin", "x64", "VirtualApple @ 2.50GHz"), "darwin-arm64");
  assert.equal(cliPlatform("darwin", "x64", "Intel(R) Core(TM) i7"), "darwin-x64");
  assert.equal(cliPlatform("win32", "x64", "AMD Ryzen"), "win32-x64");
  assert.ok(new ClaudeProgram("/r", { platform: "win32-x64" }).path.endsWith("claude.exe"));

  for (const [platform, { integrity, bytes }] of Object.entries(CLI_RELEASE.packages)) {
    assert.match(integrity, /^sha512-[A-Za-z0-9+/]{86}==$/, platform);
    assert.ok(bytes > 100_000_000, platform);
  }
}

registry.close();

registry.closeAllConnections();

console.log("cli install: ok");

process.exit(0);
