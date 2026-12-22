import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { isRec, stringOf } from "../decode.js";
import { tempDir } from "../test-tmp.js";
import { startRelay } from "./relay.js";
import type { GatewayCredential, RelayAddress, RelayUpstream } from "./relay.js";

const OLD = `vdat_${"o".repeat(43)}`;
const NEW = `vdat_${"n".repeat(43)}`;

/** One request as the stand-in gateway got it. */
interface Received {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  rawHeaders: Array<string>;
  body: string;
}

const received: Array<Received> = [];
let answer: (req: Received, res: ServerResponse) => void = (_req, res) => res.end("{}");
let closedEarly = 0;

const gateway = createServer((req, res) => {
  const chunks: Array<Buffer> = [];

  req.on("data", (chunk: Buffer) => chunks.push(chunk));
  res.on("close", () => {
    if (!res.writableFinished) {
      closedEarly += 1;
    }
  });
  req.on("end", () => {
    const got = {
      method: req.method ?? "",
      url: req.url ?? "",
      headers: req.headers,
      rawHeaders: req.rawHeaders,
      body: Buffer.concat(chunks).toString("utf8"),
    };

    received.push(got);
    answer(got, res);
  });
});

await new Promise<void>((resolve) => {
  gateway.listen(0, "127.0.0.1", resolve);
});

const address = gateway.address();

assert.ok(address !== null && typeof address === "object");

const ORIGIN = `http://127.0.0.1:${address.port}`;
const tokenOf = (req: Received) => (req.headers.authorization ?? "").replace("Bearer ", "");

/** An account plugin holding `tokens`: `reject` moves on to the next one. */
function account(tokens: Array<string>, signedIn = true): RelayUpstream & { rejected: number } {
  const upstream = {
    rejected: 0,
    origin: (): string | undefined => ORIGIN,
    credential: async (): Promise<GatewayCredential | undefined> => {
      const token = tokens[0];

      return token === undefined
        ? undefined
        : {
            token,
            reject: async () => {
              upstream.rejected += 1;

              if (tokens.length > 1) {
                tokens.shift();
              }
            },
          };
    },
    signedIn: async () => signedIn,
    log: () => {},
  };

  return upstream;
}

/** Ask the relay the way Claude Code does. */
async function claude(
  relay: RelayAddress,
  {
    path = "/v1/messages?beta=true",
    method = "POST",
    key = relay.key,
    body = '{"model":"m"}',
  } = {},
) {
  const reply = await fetch(`${relay.baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      "anthropic-beta": "a,b",
      "X-VibeDev-Sign": "forged",
    },
    ...(method === "GET" ? {} : { body }),
  });

  return { status: reply.status, text: await reply.text(), headers: reply.headers };
}

/** The message of an error in the API's shape. */
const messageOf = (text: string): string => {
  const reply: unknown = JSON.parse(text);

  return (isRec(reply) && isRec(reply.error) && stringOf(reply.error.message)) || "";
};

/** Wait up to two seconds for `done`; the assertion after it says what was missing. */
const until = async (done: () => boolean) => {
  for (let i = 0; i < 100 && !done(); i += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  }
};

const file = join(tempDir("omc-relay-"), "relay.json");

let relay = await startRelay(file, account([OLD]));

{
  answer = (_req, res) => {
    res.writeHead(200, { "content-type": "application/json", "request-id": "req_1" });
    res.end('{"ok":true}');
  };

  const reply = await claude(relay);
  const [got] = received;

  assert.ok(got);
  assert.deepEqual([reply.status, reply.text], [200, '{"ok":true}']);
  assert.equal(reply.headers.get("request-id"), "req_1", "the gateway's own headers come back");
  assert.equal(got.url, "/v1/messages?beta=true", "the query is passed on");
  assert.equal(got.body, '{"model":"m"}');
  assert.equal(tokenOf(got), OLD, "the login replaces the local value");
  assert.ok(!JSON.stringify(got.headers).includes(relay.key), "the local value stays here");
  assert.equal(got.headers["anthropic-beta"], "a,b");
  assert.equal(got.headers["x-vibedev-kid"], "fk-claude-v1");

  const ts = String(got.headers["x-vibedev-ts"]);
  const digest = createHash("sha256").update(got.body).digest("hex");

  assert.equal(
    got.headers["x-vibedev-sign"],
    createHmac("sha256", OLD).update(["POST", "/v1/messages", ts, digest].join("\n")).digest("hex"),
    "signed by the relay, over the bytes it sent, and the caller's own value is dropped",
  );
  assert.ok(Math.abs(Date.now() - Number(ts)) < 60_000);
}

{
  // A computer whose clock is ten minutes slow: the gateway would refuse its signatures, so the time
  // the gateway's own answers carry is the one that is signed.
  const signedAt = () => Number(received.at(-1)?.headers["x-vibedev-ts"]) - Date.now();
  let ahead = 600_000;

  answer = (_req, res) => {
    res.setHeader("Date", new Date(Date.now() + ahead).toUTCString());
    res.end("{}");
  };

  await claude(relay);
  assert.ok(Math.abs(signedAt()) < 60_000, "nothing is known of the gateway's clock yet");
  await claude(relay);
  assert.ok(Math.abs(signedAt() - ahead) < 60_000, "signed with the gateway's time");

  ahead = 0;
  await claude(relay);
  await claude(relay);
  assert.ok(Math.abs(signedAt()) < 60_000, "and with this computer's once it is right");
}

{
  received.length = 0;

  assert.equal((await claude(relay, { key: "guess" })).status, 403);
  assert.equal((await claude(relay, { path: "/v1/models", method: "GET" })).status, 404);
  assert.equal((await claude(relay, { path: "/v1/messages/batches" })).status, 404);
  assert.equal(received.length, 0, "neither a stranger nor another path reaches the gateway");

  assert.equal((await claude(relay, { path: "/v1/messages/count_tokens?beta=true" })).status, 200);
}

{
  // The hourly renewal, in the middle of a task: Claude sees nothing of it.
  const renewing = account([OLD, NEW]);

  relay = await startRelay(file, renewing);
  received.length = 0;
  answer = (req, res) => {
    res.writeHead(tokenOf(req) === NEW ? 200 : 401);
    res.end("{}");
  };

  assert.equal((await claude(relay)).status, 200);
  assert.deepEqual(received.map(tokenOf), [OLD, NEW]);
  assert.equal(received[0]?.body, received[1]?.body, "the same body goes out again");
  assert.equal(renewing.rejected, 1);
}

{
  // The account plugin could not renew it (no network) and hands out the old token again.
  answer = (_req, res) => {
    res.writeHead(401);
    res.end("{}");
  };

  relay = await startRelay(file, account([OLD]));
  received.length = 0;

  const stuck = await claude(relay);

  assert.equal(stuck.status, 503, "Claude tries again on its own");
  assert.equal(received.length, 1, "the refused token is not sent twice");

  relay = await startRelay(file, account([OLD, NEW]));

  const refused = await claude(relay);

  assert.equal(refused.status, 403, "a login refused twice ends the turn, never as a 401");
  assert.match(messageOf(refused.text), /VibeDev/);
}

{
  relay = await startRelay(file, account([], false));

  const out = await claude(relay);

  assert.equal(out.status, 403);
  assert.match(messageOf(out.text), /signed out of VibeDev/i);

  relay = await startRelay(file, account([], true));
  assert.equal((await claude(relay)).status, 503, "signed in without a token is worth a retry");

  relay = await startRelay(file, { ...account([OLD]), origin: () => undefined });
  assert.equal((await claude(relay)).status, 503, "the account plugin may still be mounting");
}

{
  // A gateway key saved in Settings: sent as it is, without a signature, and never renewed.
  const saved = account(["sk-saved-key"]);

  relay = await startRelay(file, saved);
  received.length = 0;
  answer = (_req, res) => res.end("{}");

  assert.equal((await claude(relay)).status, 200);
  assert.equal(received[0]?.headers["x-vibedev-sign"], undefined);
  assert.equal(received[0]?.headers["x-vibedev-kid"], undefined);

  answer = (_req, res) => {
    res.writeHead(401);
    res.end("{}");
  };

  const refused = await claude(relay);

  assert.equal(refused.status, 403);
  assert.match(messageOf(refused.text), /key you saved/);
  assert.equal(saved.rejected, 0);
}

{
  relay = await startRelay(file, { ...account([OLD]), origin: () => "http://127.0.0.1:9" });

  const down = await claude(relay);

  assert.equal(down.status, 502, "Claude retries a gateway that cannot be reached");
  assert.doesNotMatch(down.text, /vdat_/);
}

const inBun = process.versions.bun !== undefined;

// Bun's server does not say that a client hung up mid-answer; node's, which dsh runs on, does.
if (!inBun) {
  // Stop: Claude hangs up while the answer is still streaming.
  relay = await startRelay(file, account([OLD]));
  closedEarly = 0;
  answer = (_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write("event: ping\n\n");
  };

  await new Promise<void>((resolve, reject) => {
    const req = request(
      `${relay.baseUrl}/v1/messages`,
      { method: "POST", headers: { Authorization: `Bearer ${relay.key}` } },
      (res) => {
        res.once("data", () => {
          req.destroy();
          resolve();
        });
        res.on("error", () => {});
      },
    );

    req.on("error", reject);
    req.end("{}");
  });

  await until(() => closedEarly === 1);
  assert.equal(closedEarly, 1, "the gateway's request ends with Claude's");
}

{
  // New plugin code takes over: the request already running ends as it began, the next one is
  // answered through the new mount, on the same address.
  let release = () => {};

  answer = (req, res) => {
    if (tokenOf(req) === OLD) {
      release = () => res.end("old");
    } else {
      res.end("new");
    }
  };

  received.length = 0;

  const before = await startRelay(file, account([OLD]));
  const running = claude(before);

  await until(() => received.length > 0);

  const after = await startRelay(file, account([NEW]));

  assert.deepEqual(after, before, "the address a kept Claude process holds stays good");
  assert.equal((await claude(after)).text, "new");
  release();
  assert.equal((await running).text, "old");
}

{
  // Across a dsh restart the port and the local value come from the file.
  const saved = JSON.parse(readFileSync(file, "utf8"));

  assert.deepEqual({ baseUrl: `http://127.0.0.1:${saved.port}`, key: saved.key }, relay);

  if (process.platform !== "win32") {
    assert.equal(statSync(file).mode & 0o777, 0o600, "only this user can read the local value");
  }

  // That port is still taken here, so a relay started from the same file finds another one, keeps
  // the value and remembers the new port.
  const second = join(tempDir("omc-relay-"), "relay.json");

  writeFileSync(second, JSON.stringify(saved));

  const moved = await startRelay(second, account([OLD]));

  assert.notEqual(moved.baseUrl, relay.baseUrl);
  assert.equal(moved.key, relay.key);
  assert.equal(moved.baseUrl, `http://127.0.0.1:${JSON.parse(readFileSync(second, "utf8")).port}`);

  // A file that is not ours is replaced, not trusted.
  const broken = join(tempDir("omc-relay-"), "relay.json");

  writeFileSync(broken, '{"port":"80","key":"short"}');
  assert.ok((await startRelay(broken, account([OLD]))).key.length > 40);
}

gateway.close();

gateway.closeAllConnections();

if (inBun) {
  // The whole file again under node, the runtime the relay really runs on.
  const built = join(tempDir("omc-relay-node-"), "relay.test.mjs");
  const build = ["build", import.meta.filename, "--target=node", "--outfile", built];

  execFileSync(process.execPath, build);
  execFileSync("node", [built], { stdio: "inherit", env: { ...process.env, NODE_ENV: "test" } });
}

console.log(`relay: ok (${inBun ? "bun" : "node"})`);

process.exit(0);
