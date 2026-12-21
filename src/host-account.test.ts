import assert from "node:assert/strict";
import { ClaudeCodeAdapter, Config } from "./adapter.js";
import { fakePluginContext } from "./test-context.js";

const oldBase = process.env.ANTHROPIC_BASE_URL;
const oldToken = process.env.ANTHROPIC_AUTH_TOKEN;

try {
  process.env.ANTHROPIC_BASE_URL = "https://api.vibedev.studio";
  delete process.env.ANTHROPIC_AUTH_TOKEN;

  let requested = "";
  let rejected = 0;

  const ctx = fakePluginContext({
    on() {},
    sessions: { get: () => undefined },
    agents: { get: () => undefined },
    services: {
      deepseekAccount: {
        resolveRequestCredential: async (url) => {
          requested = url;

          return {
            headers: { "x-dsh-auth-token": "host-token" },
            reject: async () => {
              rejected += 1;
            },
          };
        },
      },
    },
  });

  const adapter = new ClaudeCodeAdapter(ctx, Config({ providerId: "claude-code-host-test" }));
  const env = await adapter["claudeEnv"]();

  assert.equal(env.ANTHROPIC_AUTH_TOKEN, "host-token", "the host account token wins");
  assert.equal(requested, "https://api.vibedev.studio/v1/models");
  assert.equal(env.ANTHROPIC_BASE_URL, "https://api.vibedev.studio");

  const source = await adapter["gatewayCatalogSource"]();

  assert.equal(source?.headers.Authorization, "Bearer host-token");
  assert.equal(typeof source?.reject, "function", "the source carries the lease rejection");

  await source?.reject?.();

  assert.equal(rejected, 1);

  process.env.ANTHROPIC_AUTH_TOKEN = "env-token";

  const fallbackCtx = fakePluginContext({
    on() {},
    sessions: { get: () => undefined },
    agents: { get: () => undefined },
    services: { deepseekAccount: { resolveRequestCredential: async () => undefined } },
  });

  const fallback = new ClaudeCodeAdapter(
    fallbackCtx,
    Config({ providerId: "claude-code-host-fallback-test" }),
  );

  assert.equal((await fallback["claudeEnv"]()).ANTHROPIC_AUTH_TOKEN, "env-token");
} finally {
  if (oldBase === undefined) {
    delete process.env.ANTHROPIC_BASE_URL;
  } else {
    process.env.ANTHROPIC_BASE_URL = oldBase;
  }

  if (oldToken === undefined) {
    delete process.env.ANTHROPIC_AUTH_TOKEN;
  } else {
    process.env.ANTHROPIC_AUTH_TOKEN = oldToken;
  }
}
