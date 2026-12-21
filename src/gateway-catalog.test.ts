import assert from "node:assert/strict";
import { getCatalog, resolveModelInfo } from "./adapter/catalog.js";
import type { CliModel } from "./process.js";

const IDS = [
  "claude-fable-5",
  "claude-fable-5-1",
  "claude-fable-5-2",
  "claude-haiku-4-5",
  "claude-haiku-5-5",
  "claude-opus-4-6",
  "claude-opus-4-7",
  "claude-opus-4-8",
  "claude-opus-5",
  "claude-opus-5-5",
  "claude-sonnet-4-6",
  "claude-sonnet-5",
  "claude-sonnet-5-5",
];

const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

function apiModel(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    display_name: id === "claude-opus-5-5" ? "Claude Opus 5.5" : id,
    model_family: { id: "claude" },
    protocol: "anthropic",
    capabilities: {
      context_window: id === "claude-haiku-4-5" ? 200_000 : 1_000_000,
      reasoning_levels: id === "claude-haiku-4-5" ? [] : EFFORTS,
      allowed_endpoints: ["/v1/messages"],
      ...(id === "claude-haiku-4-5" ? {} : extra),
    },
  };
}

const body = {
  data: [
    ...IDS.map((id) => apiModel(id)),
    { id: "gpt-6-astra", model_family: { id: "openai" }, protocol: "openai", capabilities: {} },
    {
      id: "claude-not-messages",
      model_family: { id: "claude" },
      protocol: "anthropic",
      capabilities: { allowed_endpoints: ["/v1/responses"] },
    },
  ],
};

const cli: Array<CliModel> = [
  {
    value: "default",
    resolvedModel: "claude-opus-5-5",
    displayName: "Default (recommended)",
    efforts: EFFORTS,
  },
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus", efforts: EFFORTS },
  {
    value: "claude-fable-5-1[1m]",
    resolvedModel: "claude-fable-5-1",
    displayName: "Fable",
    efforts: EFFORTS,
  },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet", efforts: EFFORTS },
  { value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku", efforts: EFFORTS },
];

const source = {
  baseUrl: "https://api.vibedev.studio",
  headers: { Authorization: "Bearer test-token" },
};

const seen: Array<{ url: string; headers: Headers }> = [];

const fetchImpl: typeof fetch = async (input, init) => {
  const url = new Request(input).url;

  seen.push({
    url,
    headers: new Headers(init?.headers),
  });

  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};

// The gateway is the whole Claude list, while the CLI lineup only contributes Default (and the
// aliases it cannot own because a base row with the same id exists).
const listed = await getCatalog(fetchImpl, cli, undefined, undefined, source);

assert.deepEqual(
  listed.map((m) => m.id),
  ["default", ...IDS],
  "all gateway Claude models are listed, once, after Default",
);

assert.equal(
  listed.some((m) => m.id === "claude-not-messages"),
  false,
  "non-messages rows are dropped",
);

assert.equal(
  listed.some((m) => m.id === "gpt-6-astra"),
  false,
  "non-Claude models are dropped",
);

assert.equal(seen.length, 1, "one Models API read");

assert.equal(seen[0]!.url, "https://api.vibedev.studio/v1/models");

assert.equal(seen[0]!.headers.get("authorization"), "Bearer test-token");

assert.equal(seen[0]!.headers.get("anthropic-version"), "2023-06-01");

// A second listing uses the TTL cache and does not read the gateway again.
const again = await getCatalog(fetchImpl, cli, undefined, undefined, source);

assert.deepEqual(
  again.map((m) => m.id),
  listed.map((m) => m.id),
);

assert.equal(seen.length, 1, "the same source is cached");

// The metadata resolves through the gateway rows, not only through the CLI's five-row lineup.
const info = resolveModelInfo("claude-code", "claude-fable-5-2", listed);

assert.equal(info.context?.contextWindow, 1_000_000);

assert.deepEqual(
  info.reasoning?.efforts.map((e) => e.id),
  EFFORTS,
  "gateway reasoning levels become efforts",
);

assert.equal(listed.find((m) => m.id === "claude-haiku-4-5")?.contextWindow, 200_000);

// A base URL that already ends in /v1 gets /models, not /v1/v1/models.
await getCatalog(fetchImpl, cli, undefined, undefined, {
  baseUrl: "https://gateway.example/v1",
  headers: { Authorization: "Bearer other" },
});

assert.equal(seen.at(-1)?.url, "https://gateway.example/v1/models");

// A rejected gateway credential is returned to its owner for invalidation.
{
  let rejected = 0;

  const unauthorized: typeof fetch = async () =>
    new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });

  await getCatalog(unauthorized, [], undefined, undefined, {
    baseUrl: "https://unauthorized.example",
    headers: { Authorization: "Bearer bad-token" },
    reject: async () => {
      rejected += 1;
    },
  });

  assert.equal(rejected, 1, "a 401 releases the credential");
}
