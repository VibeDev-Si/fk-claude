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

  delete process.env.ANTHROPIC_BASE_URL;
  delete process.env.ANTHROPIC_AUTH_TOKEN;

  // A fresh install has no settings ANTHROPIC_BASE_URL. The VibeDev account plugin supplies the
  // gateway origin once the host account is signed in.
  const originCtx = fakePluginContext({
    on() {},
    sessions: { get: () => undefined },
    agents: { get: () => undefined },
    services: {
      vibedevMedia: {
        account: async () => ({ gatewayOrigin: "https://api.vibedev.studio", signedIn: true }),
      },
      deepseekAccount: {
        resolveRequestCredential: async () => ({
          headers: { "x-dsh-auth-token": "origin-token" },
          reject: async () => undefined,
        }),
      },
    },
  });

  const originAdapter = new ClaudeCodeAdapter(
    originCtx,
    Config({ providerId: "claude-code-host-origin-test" }),
  );

  const originEnv = await originAdapter["claudeEnv"]();

  assert.equal(originEnv.ANTHROPIC_BASE_URL, "https://api.vibedev.studio");
  assert.equal(originEnv.ANTHROPIC_AUTH_TOKEN, "origin-token");

  const signedOutCtx = fakePluginContext({
    on() {},
    sessions: { get: () => undefined },
    agents: { get: () => undefined },
    services: {
      vibedevMedia: {
        account: async () => ({ gatewayOrigin: "https://api.vibedev.studio", signedIn: false }),
      },
      deepseekAccount: {
        resolveRequestCredential: async () => ({ headers: {}, reject: async () => undefined }),
      },
    },
  });

  const signedOut = new ClaudeCodeAdapter(
    signedOutCtx,
    Config({ providerId: "claude-code-host-signed-out-test" }),
  );

  assert.equal((await signedOut["claudeEnv"]()).ANTHROPIC_BASE_URL, undefined);

  {
    delete process.env.ANTHROPIC_BASE_URL;
    delete process.env.ANTHROPIC_AUTH_TOKEN;

    const noLogin = new ClaudeCodeAdapter(
      signedOutCtx,
      Config({ providerId: "claude-code-vibedev-no-login-test", command: "/bin/false" }),
    );

    await assert.rejects(
      noLogin.listModels("claude-code-vibedev-no-login-test"),
      /VibeDev/,
      "a signed-out VibeDev account does not leave a usable model list on view",
    );
    assert.notEqual(noLogin.providerInfo(noLogin.providerId).name, noLogin.displayName);
  }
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
