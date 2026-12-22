import assert from "node:assert/strict";
import { ClaudeCodeAdapter, Config } from "./adapter.js";
import { fakePluginContext } from "./test-context.js";
import { clearVibedevApiKey, setVibedevApiKey } from "./vibedev-key.js";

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
  // gateway origin once the VibeDev account is signed in. Its own credential chain (reached
  // through vibedevMedia.runtime.http.options) is the real VibeDev account token.
  let vibedevRejected = 0;

  const originCtx = fakePluginContext({
    on() {},
    sessions: { get: () => undefined },
    agents: { get: () => undefined },
    services: {
      vibedevMedia: {
        account: async () => ({ gatewayOrigin: "https://api.vibedev.studio", signedIn: true }),
        runtime: {
          http: {
            origin: "https://api.vibedev.studio",
            options: {
              resolveCredential: async () => ({ token: "vibedev-token", kind: "plugin" }),
              rejectToken: async () => {
                vibedevRejected += 1;
              },
            },
          },
        },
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
  assert.equal(originEnv.ANTHROPIC_AUTH_TOKEN, "vibedev-token");
  assert.equal(
    await originAdapter["claudeEnv"]().then((e) => e.ANTHROPIC_AUTH_TOKEN),
    "vibedev-token",
  );
  const gatewayChild = originAdapter.localEnvOverride();

  assert.equal(gatewayChild?.ANTHROPIC_BASE_URL, "https://api.vibedev.studio");
  assert.equal(gatewayChild?.ANTHROPIC_AUTH_TOKEN, "vibedev-token");

  const originSource = await originAdapter["gatewayCatalogSource"]();

  assert.equal(originSource?.headers.Authorization, "Bearer vibedev-token");
  await originSource?.reject?.();
  assert.equal(vibedevRejected, 1);

  const signedOutCtx = fakePluginContext({
    on() {},
    sessions: { get: () => undefined },
    agents: { get: () => undefined },
    services: {
      vibedevMedia: {
        account: async () => ({ gatewayOrigin: "https://api.vibedev.studio", signedIn: false }),
        runtime: { http: { origin: "https://api.vibedev.studio" } },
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

  const signedOutEnv = await signedOut["claudeEnv"]();

  assert.equal(signedOutEnv.ANTHROPIC_BASE_URL, "https://api.vibedev.studio");
  assert.equal(signedOutEnv.ANTHROPIC_AUTH_TOKEN, undefined);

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

  {
    await setVibedevApiKey("sk-manual-gateway-key");

    try {
      const manual = new ClaudeCodeAdapter(
        originCtx,
        Config({ providerId: "claude-code-host-manual-key-test" }),
      );

      const manualEnv = await manual["claudeEnv"]();

      assert.equal(
        manualEnv.ANTHROPIC_AUTH_TOKEN,
        "sk-manual-gateway-key",
        "a key saved in Settings overrides the VibeDev account credential",
      );
      assert.equal(
        (await manual["gatewayCatalogSource"]())?.headers.Authorization,
        "Bearer sk-manual-gateway-key",
      );

      await clearVibedevApiKey();

      assert.equal(
        (await manual["claudeEnv"]()).ANTHROPIC_AUTH_TOKEN,
        "vibedev-token",
        "clearing the saved key goes back to the VibeDev account chain",
      );
    } finally {
      await clearVibedevApiKey();
    }
  }

  {
    // A concurrent claudeEnv (a model listing, a status read) must not clear the gateway env
    // while another call is awaiting its credential: the spawn reads these fields later.
    const raced = new ClaudeCodeAdapter(
      originCtx,
      Config({ providerId: "claude-code-host-credential-race-test" }),
    );

    await raced["claudeEnv"]();

    const original = raced["hostAccountGatewayCredential"].bind(raced);
    let release!: () => void;

    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    raced["hostAccountGatewayCredential"] = async (baseUrl: string) => {
      await gate;

      return original(baseUrl);
    };

    const pending = raced["claudeEnv"]();

    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    assert.equal(
      raced.localEnvOverride()?.ANTHROPIC_AUTH_TOKEN,
      "vibedev-token",
      "a pending claudeEnv keeps the already-resolved gateway env for a spawn",
    );

    release();
    await pending;
    raced["hostAccountGatewayCredential"] = original;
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
