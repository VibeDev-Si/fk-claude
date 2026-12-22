// How the VibeDev gateway tells an FK Claude request apart from any other request a signed-in
// VibeDev user can send: three headers signed with the login token the request itself carries. The
// gateway holds the same rule (its docs/operations/fk-claude-group.md), so a change to what is
// signed here needs the same change there, under a new `KID`.
import { createHash, createHmac } from "node:crypto";

/** Names the signing rule, so the gateway can keep accepting this one beside a later one. */
const KID = "fk-claude-v1";

/** What every VibeDev login token starts with; a gateway key a person saved (`sk-…`) does not. */
const LOGIN_TOKEN_PREFIX = "vdat_";

/** Whether `token` is a VibeDev login, which expires and is renewed, rather than a gateway key. */
export const isLoginToken = (token: string): boolean => token.startsWith(LOGIN_TOKEN_PREFIX);

/** One request as the gateway will receive it. */
export interface RequestToSign {
  method: string;
  /** The path as sent. Its query is left out of what is signed. */
  path: string;
  body: Uint8Array;
  token: string;
  /** Milliseconds since the epoch. The gateway refuses a time more than five minutes off its own. */
  at: number;
}

/** The signature headers for one request. None for a gateway key: the gateway checks a signature
 *  only beside a login. */
export function signatureHeaders({
  method,
  path,
  body,
  token,
  at,
}: RequestToSign): Record<string, string> {
  if (!isLoginToken(token)) {
    return {};
  }

  const [route = ""] = path.split("?");
  const digest = createHash("sha256").update(body).digest("hex");
  const signed = [method, route, String(at), digest].join("\n");

  return {
    "X-VibeDev-Kid": KID,
    "X-VibeDev-Ts": String(at),
    "X-VibeDev-Sign": createHmac("sha256", token).update(signed).digest("hex"),
  };
}
