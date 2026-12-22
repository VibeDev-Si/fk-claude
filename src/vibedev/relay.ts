// The loopback service between Claude Code and the VibeDev gateway. A Claude process gets one local
// address and one local value for its whole life. The VibeDev login token, which is replaced every
// hour, is read here for each request, so a renewal never ends a running task and the token never
// enters Claude's environment.
import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Agent as HttpAgent, createServer, request as httpRequest } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { pipeline } from "node:stream/promises";
import { isRec, numberValue, stringOf } from "../decode.js";
import { serverText } from "../locale.js";
import { writeJson } from "../state.js";
import { isLoginToken, signatureHeaders } from "./sign.js";

/** One credential for the gateway, and how to say that the gateway refused it. */
export interface GatewayCredential {
  token: string;
  reject: () => Promise<void>;
}

/** What the relay asks of the mount it runs for, asked again for every request. */
export interface RelayUpstream {
  /** The gateway's origin, or undefined while no VibeDev account plugin is mounted. */
  origin: () => string | undefined;
  credential: (origin: string) => Promise<GatewayCredential | undefined>;
  /** Whether a VibeDev account is signed in. Asked only when there is no credential, to tell
   *  "signed out" from "no token at this moment", which Claude should retry. */
  signedIn: () => Promise<boolean>;
  log: (level: "info" | "warn", msg: string) => void;
}

/** What a Claude process is given to reach the relay. */
export interface RelayAddress {
  baseUrl: string;
  /** The local value. It opens this relay and nothing else. */
  key: string;
}

/** A listening relay. `handle` is replaced by every mount, so new plugin code answers the next
 *  request while the requests already running keep the code they started with. */
interface RunningRelay {
  port: number;
  key: string;
  handle: (req: IncomingMessage, res: ServerResponse) => void;
}

/** The relays of this process by the file each keeps its port in. On globalThis: a hot reload loads
 *  this module again, and the Claude processes it adopts still talk to the first one's port. */
const RELAYS = Symbol.for("dsh-oh-my-claude.vibedev-relays");

/** The process-wide map above, made on first use. */
const relays = (): Map<string, Promise<RunningRelay>> => {
  // This plugin's own key on globalThis, typed here once
  const g: typeof globalThis & { [RELAYS]?: Map<string, Promise<RunningRelay>> } = globalThis;

  return (g[RELAYS] ??= new Map<string, Promise<RunningRelay>>());
};

/** The only two requests that are passed on. */
const ROUTES = new Set(["/v1/messages", "/v1/messages/count_tokens"]);

/** Where a new relay looks for a port: below the ranges systems hand to outgoing connections
 *  (Linux from 32768, macOS and Windows from 49152), so the saved one is still free after dsh
 *  restarts and a Claude process kept alive meanwhile finds the relay again. */
const PORTS = { from: 20_000, to: 32_000, tries: 20 };

/** How long an unused connection to the gateway is kept. Short, because one that died while the
 *  computer slept looks alive until a request hangs on it. */
const IDLE_CONNECTION_MS = 15_000;

/** Headers that belong to one connection, and the ones the relay writes itself. */
const NOT_SENT = new Set([
  "authorization",
  "connection",
  "content-length",
  "expect",
  "host",
  "keep-alive",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "x-api-key",
]);

const NOT_RETURNED = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/** An answer the relay gives itself, in the shape of the API's own errors. A 403 ends the turn at
 *  once; Claude Code waits minutes on a 401 and retries a 5xx on its own. */
interface Refusal {
  status: 403 | 404 | 502 | 503;
  message: string;
}

const REFUSAL_TYPES = {
  403: "permission_error",
  404: "not_found_error",
  502: "api_error",
  503: "api_error",
} as const;

/** `[name, value]` for each header of a raw header list, minus `dropped`, in the order and
 *  spelling they arrived in. */
function headerPairs(
  raw: ReadonlyArray<string>,
  dropped: ReadonlySet<string>,
): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];

  for (let i = 0; i + 1 < raw.length; i += 2) {
    const name = raw[i] ?? "";

    if (!dropped.has(name.toLowerCase())) {
      pairs.push([name, raw[i + 1] ?? ""]);
    }
  }

  return pairs;
}

/** Everything Claude sent as the body, whole: the signature covers all of it. Rejects when Claude
 *  hangs up before the end. */
const bodyOf = (req: IncomingMessage): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Array<Buffer> = [];

    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });

/** Whether the caller holds the local value, compared without telling how much of it matched. */
function isOurClaude(req: IncomingMessage, key: string): boolean {
  const given = Buffer.from(req.headers.authorization ?? "");
  const wanted = Buffer.from(`Bearer ${key}`);

  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/** Whether `hostname` is this computer, which no proxy can reach. */
const isLoopback = (hostname: string): boolean =>
  hostname === "localhost" || hostname === "[::1]" || hostname.startsWith("127.");

/**
 * The proxy settings the app resolved at start (it writes its answer back into these variables), as
 * node's own agent reads them. A proxy that is not an HTTP one is left out: node refuses the whole
 * agent over it, and the app sends its own requests direct then too.
 */
function proxySettings(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};

  for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"]) {
    const value = env[name]?.trim() ?? "";

    if (/^https?:\/\//i.test(value)) {
      out[name] = value;
    }
  }

  const direct = env.NO_PROXY ?? env.no_proxy;

  if (direct !== undefined && Object.keys(out).length > 0) {
    out.NO_PROXY = direct;
  }

  return out;
}

let pool: { id: string; agent: HttpAgent | HttpsAgent } | undefined;

/** The connections kept to the gateway, made again when the address or the proxy settings differ.
 *  The replaced pool is left to run dry: requests may still be streaming over it. */
function agentFor(target: URL): HttpAgent | HttpsAgent {
  const proxyEnv = isLoopback(target.hostname) ? {} : proxySettings(process.env);
  const id = JSON.stringify([target.protocol, proxyEnv]);

  if (pool?.id !== id) {
    const Agent = target.protocol === "https:" ? HttpsAgent : HttpAgent;

    pool = { id, agent: new Agent({ keepAlive: true, timeout: IDLE_CONNECTION_MS, proxyEnv }) };
  }

  return pool.agent;
}

/** A clock is off when it differs from the gateway's by more than this: the time an answer carries is
 *  in whole seconds, and the answer took a moment to arrive. */
const CLOCK_SLACK_MS = 60_000;

/** The gateway's clock minus this computer's, zero while the two agree. The gateway takes a request
 *  whose signature is more than five minutes off for one that is not FK Claude's, so a computer with
 *  a wrong clock signs with the gateway's time. */
let clockOffset = 0;

/** Learn the gateway's clock from the time its answer carries. */
function readClock(answer: IncomingMessage): void {
  const offset = Date.parse(answer.headers.date ?? "") - Date.now();

  if (!Number.isNaN(offset)) {
    clockOffset = Math.abs(offset) > CLOCK_SLACK_MS ? offset : 0;
  }
}

/** Send Claude's request on to the gateway under `token`, resolving once its headers are back. The
 *  body goes out byte for byte: it is what the signature covers. */
function send(target: URL, { req, body, token, signal }: SendOptions): Promise<IncomingMessage> {
  const method = req.method ?? "POST";

  const headers = {
    ...Object.fromEntries(
      headerPairs(req.rawHeaders, NOT_SENT).filter(([name]) => !/^x-vibedev-/i.test(name)),
    ),
    Authorization: `Bearer ${token}`,
    ...signatureHeaders({
      method,
      path: target.pathname,
      body,
      token,
      at: Date.now() + clockOffset,
    }),
    "Content-Length": String(body.length),
  };

  const request = target.protocol === "https:" ? httpsRequest : httpRequest;

  return new Promise((resolve, reject) => {
    const out = request(target, { method, headers, agent: agentFor(target), signal }, (answer) => {
      readClock(answer);
      resolve(answer);
    });

    out.on("error", reject);
    out.end(body);
  });
}

/** One request to send: Claude's own, its whole body, and what to send it with. */
interface SendOptions {
  req: IncomingMessage;
  body: Buffer;
  token: string;
  signal: AbortSignal;
}

/** Why no credential came: nobody is signed in, or the login could not be renewed just now. */
const withoutCredential = async (upstream: RelayUpstream): Promise<Refusal> =>
  (await upstream.signedIn())
    ? { status: 503, message: serverText("relayNoToken") }
    : { status: 403, message: serverText("relaySignedOut") };

/**
 * The gateway's answer to one request, or why there is none. A token the gateway refuses is reported
 * to the account plugin, which renews it, and the request goes out once more under the new one: that
 * is what carries a task across the hourly renewal.
 */
async function ask(
  upstream: RelayUpstream,
  request: Omit<SendOptions, "token">,
): Promise<IncomingMessage | Refusal> {
  const origin = upstream.origin();

  if (origin === undefined) {
    return { status: 503, message: serverText("relayNoAccount") };
  }

  const target = new URL(request.req.url ?? "/", origin);
  const first = await upstream.credential(origin);

  if (first === undefined) {
    return withoutCredential(upstream);
  }

  const answer = await send(target, { ...request, token: first.token });

  if (answer.statusCode !== 401) {
    return answer;
  }

  answer.resume();

  if (!isLoginToken(first.token)) {
    return { status: 403, message: serverText("relayKeyRefused") };
  }

  await first.reject().catch(() => {});
  const renewed = await upstream.credential(origin);

  if (renewed === undefined) {
    return withoutCredential(upstream);
  }

  // The same token again: the account plugin keeps the old one when it could not reach the gateway
  // to renew it, so this passes with the next try.
  if (renewed.token === first.token) {
    return { status: 503, message: serverText("relayNoToken") };
  }

  const second = await send(target, { ...request, token: renewed.token });

  if (second.statusCode !== 401) {
    return second;
  }

  second.resume();

  return { status: 403, message: serverText("relayLoginRefused") };
}

/** Whether `ask` ended without an answer of the gateway's. */
const isRefusal = (answer: IncomingMessage | Refusal): answer is Refusal => "message" in answer;

/** Answer with an error of the relay's own. */
function refuse(res: ServerResponse, { status, message }: Refusal): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ type: "error", error: { type: REFUSAL_TYPES[status], message } }));
}

/** The short reason a connection failed: node's code, which names no address and no credential. */
const failureCode = (cause: unknown): string =>
  (isRec(cause) ? stringOf(cause.code) : undefined) ??
  (cause instanceof Error ? cause.name : "unknown");

/** Answer one request from Claude. Never rejects: whatever fails ends the response instead. */
async function answerClaude(
  req: IncomingMessage,
  res: ServerResponse,
  key: string,
  upstream: RelayUpstream,
): Promise<void> {
  if (!isOurClaude(req, key)) {
    refuse(res, { status: 403, message: "This address is only for FK Claude inside VibeDev." });

    return;
  }

  if (req.method !== "POST" || !ROUTES.has((req.url ?? "").split("?")[0] ?? "")) {
    refuse(res, { status: 404, message: "Only /v1/messages is served here." });

    return;
  }

  const gone = new AbortController();

  // Claude hung up (Stop, a killed process): the gateway must stop generating, and billing, too.
  res.on("close", () => {
    if (!res.writableFinished) {
      gone.abort();
    }
  });

  try {
    const answer = await ask(upstream, { req, body: await bodyOf(req), signal: gone.signal });

    if (isRefusal(answer)) {
      upstream.log("warn", `relay: answered ${answer.status}: ${answer.message}`);
      refuse(res, answer);

      return;
    }

    res.writeHead(answer.statusCode ?? 502, headerPairs(answer.rawHeaders, NOT_RETURNED).flat());
    res.flushHeaders();
    await pipeline(answer, res);
  } catch (error) {
    if (gone.signal.aborted) {
      return;
    }

    const code = failureCode(error);

    upstream.log("warn", `relay: request to the gateway failed: ${code}`);

    if (res.headersSent) {
      res.destroy();
    } else {
      refuse(res, { status: 502, message: serverText("relayUnreachable", { code }) });
    }
  }
}

/** Whether `server` got `port`. A port in use, or one Windows keeps for itself, is an answer. */
const listens = (server: Server, port: number): Promise<boolean> =>
  new Promise((resolve) => {
    /** The port is not to be had: drop the other listener, so the next try starts clean. */
    const failed = () => {
      server.removeListener("listening", listening);
      resolve(false);
    };

    /** The port is ours. */
    const listening = () => {
      server.removeListener("error", failed);
      resolve(true);
    };

    server.once("error", failed);
    server.once("listening", listening);
    server.listen(port, "127.0.0.1");
  });

/** The port `server` now listens on: the saved one when it is free, else a new one. */
async function listenOn(server: Server, saved: number | undefined): Promise<number> {
  const wanted = Array.from({ length: PORTS.tries }, () => randomInt(PORTS.from, PORTS.to));

  for (const port of saved === undefined ? wanted : [saved, ...wanted]) {
    if (await listens(server, port)) {
      return port;
    }
  }

  throw new Error("no free port on 127.0.0.1 for the VibeDev relay");
}

/** The port and local value of the last run, which the Claude processes kept alive across a dsh
 *  restart still hold. Undefined when there is no such file or it is not one of ours. */
async function savedRelay(file: string): Promise<{ port: number; key: string } | undefined> {
  try {
    const saved: unknown = JSON.parse(await readFile(file, "utf8"));
    const port = isRec(saved) ? numberValue(saved.port) : undefined;
    const key = isRec(saved) ? stringOf(saved.key) : undefined;

    return port === undefined || !Number.isInteger(port) || key === undefined || key.length < 32
      ? undefined
      : { port, key };
  } catch {
    return undefined;
  }
}

/** Start listening, on the port and with the value `file` holds when it can. */
async function openRelay(file: string): Promise<RunningRelay> {
  const saved = await savedRelay(file);

  const relay: RunningRelay = {
    port: 0,
    key: saved?.key ?? `fk-local-${randomBytes(32).toString("base64url")}`,
    handle: (_req, res) => refuse(res, { status: 503, message: serverText("relayNoAccount") }),
  };

  const server = createServer((req, res) => relay.handle(req, res));

  // A turn's answer can take many minutes and Claude reuses its connection between turns, so
  // neither is cut from this side.
  server.requestTimeout = 0;
  server.keepAliveTimeout = 0;
  relay.port = await listenOn(server, saved?.port);
  // An error on a listening server without a listener would take dsh down with it.
  server.on("error", () => {});
  server.unref();

  if (relay.port !== saved?.port) {
    // A folder that cannot be written costs only the stable port: this run works all the same.
    await writeJson(file, { port: relay.port, key: relay.key }, { mode: 0o600 }).catch(() => {});
  }

  return relay;
}

/**
 * Start the relay that keeps its port in `file`, or take over the one already running in this
 * process: from here on its requests are answered through `upstream`.
 */
export async function startRelay(file: string, upstream: RelayUpstream): Promise<RelayAddress> {
  const opened = relays().get(file) ?? openRelay(file);

  relays().set(file, opened);

  let relay: RunningRelay;

  try {
    relay = await opened;
  } catch (error) {
    // Not kept, so the next mount or turn tries again.
    relays().delete(file);
    throw error;
  }

  relay.handle = (req, res) => {
    // `answerClaude` ends every failure in the response, so there is nothing left to catch.
    void answerClaude(req, res, relay.key, upstream);
  };

  return { baseUrl: `http://127.0.0.1:${relay.port}`, key: relay.key };
}
