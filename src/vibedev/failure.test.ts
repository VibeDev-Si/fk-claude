import assert from "node:assert/strict";
import { serverText, setClientLocale } from "../locale.js";
import { reportsApiError, vibedevFailure } from "./failure.js";

// The texts are Claude Code 2.1.355's own, captured against a server that gave each answer.
for (const locale of ["en", "zh-CN"]) {
  setClientLocale(locale);

  const signedOut = serverText("relaySignedOut");

  assert.equal(vibedevFailure(`API Error: 403 ${signedOut}`), signedOut);
  assert.equal(vibedevFailure(`Failed to authenticate. API Error: 403 ${signedOut}`), signedOut);

  const noToken = serverText("relayNoToken");

  const advice =
    "This is a server-side issue, usually temporary — try again in a moment. If it persists, check https://status.claude.com.";

  assert.equal(vibedevFailure(`API Error: 503 ${noToken}. ${advice}`), noToken);

  const unreachable = serverText("relayUnreachable", { code: "ECONNREFUSED" });

  assert.equal(vibedevFailure(`API Error: 502 ${unreachable}. ${advice}`), unreachable);

  assert.equal(
    vibedevFailure("API Error: 403 User balance is insufficient"),
    serverText("gatewayRefused", { status: "403", detail: "User balance is insufficient" }),
  );
  assert.equal(
    vibedevFailure(`API Error: 529 Overloaded. ${advice}`),
    serverText("gatewayRefused", { status: "529", detail: "Overloaded" }),
  );
}

setClientLocale(undefined);

// Anything else is Claude Code's own to say.
const refusedModel =
  "There's an issue with the selected model (claude-opus-5). It may not exist or you may not have access to it.";

assert.equal(vibedevFailure(refusedModel), refusedModel);

assert.equal(reportsApiError(refusedModel), false);

assert.equal(reportsApiError("API Error: 400 prompt is not allowed"), true);
