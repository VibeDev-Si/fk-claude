import assert from "node:assert/strict";
import { isLoginToken, signatureHeaders } from "./sign.js";

// The vector the gateway's own tests check (sub2-vibedev, fk_claude_test.go). When this
// one breaks, FK Claude's requests are no longer recognised there.
const token = `vdat_${"A".repeat(43)}`;

const vector = {
  method: "POST",
  path: "/v1/messages",
  body: Buffer.from('{"model":"claude-opus-5-6","max_tokens":1}'),
  token,
  at: 1_766_400_000_000,
};

const SIGN = "b413a21ef044990c12569d574ad62f0d2796939e75d4346dce70ce5041d1e676";

assert.deepEqual(signatureHeaders(vector), {
  "X-VibeDev-Kid": "fk-claude-v1",
  "X-VibeDev-Ts": "1766400000000",
  "X-VibeDev-Sign": SIGN,
});

assert.equal(
  signatureHeaders({ ...vector, path: "/v1/messages?beta=true" })["X-VibeDev-Sign"],
  SIGN,
  "the query is not part of what is signed",
);

for (const [what, changed] of Object.entries({
  body: { body: Buffer.from("{}") },
  path: { path: "/v1/messages/count_tokens" },
  method: { method: "GET" },
  time: { at: vector.at + 1 },
  token: { token: `vdat_${"B".repeat(43)}` },
})) {
  assert.notEqual(
    signatureHeaders({ ...vector, ...changed })["X-VibeDev-Sign"],
    SIGN,
    `another ${what} signs differently`,
  );
}

assert.deepEqual(
  signatureHeaders({ ...vector, token: "sk-a-saved-gateway-key" }),
  {},
  "a saved gateway key goes out without a signature",
);

assert.equal(isLoginToken(token), true);

assert.equal(isLoginToken("sk-a-saved-gateway-key"), false);

console.log("sign: ok");
