// The gateway's price list, and what a turn costs by it. The rows are the gateway's own of
// 2026-12-23, and two of the turns are requests it billed when it put the 5.6 models on sale.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { TurnRecord } from "../adapter/turn.js";
import type { JsonValue } from "../dsh.js";
import { PriceBook, paidTurn, parsePrices, yuanFor } from "./prices.js";

/** One text model as the list writes it: the yuan prices, and the dollar one when it is known. */
const row = (id: string, yuan: [number, number, number, number, number], dollars?: number) => ({
  id,
  kind: "text",
  pricing: {
    currency: "CNY",
    unit: "token",
    input_per_million: yuan[0],
    output_per_million: yuan[1],
    cache_read_per_million: yuan[2],
    cache_write_per_million: yuan[3],
    cache_write_1h_per_million: yuan[4],
  },
  official:
    dollars === undefined
      ? null
      : { currency: "USD", unit: "million_tokens", input_per_million: dollars },
});

const body = {
  code: 0,
  data: {
    display_fx: { base_currency: "USD", quote_currency: "CNY", rate: 7 },
    models: [
      row("claude-opus-5-6", [6, 30, 0.3, 7.5, 12]),
      row("claude-sonnet-5-6", [3, 15, 0.15, 3.75, 6]),
      row("claude-opus-5-5", [6, 30, 0.3, 7.5, 12], 4),
      row("claude-haiku-4-5", [1.5, 7.5, 0.15, 1.875, 3], 1),
      row("gpt-5.6", [1, 2, 0.1, 1, 1], 0.1),
      {
        id: "claude-drawing",
        pricing: { currency: "CNY", unit: "image", input_per_million: 1, output_per_million: 1 },
      },
    ],
  },
};

const list = parsePrices(body);

assert.ok(list);

const near = (actual: number, wanted: number, what?: string) =>
  assert.ok(Math.abs(actual - wanted) < 1e-9, `${what ?? "yuan"}: ${actual}, not ${wanted}`);

// Only Claude's models that are sold by the token, and the ratio of the dearest of them.
{
  assert.equal(list.rate, 7);
  assert.equal(list.perDollar, 1.5);
  assert.deepEqual([...list.models.keys()].toSorted(), [
    "claude-haiku-4-5",
    "claude-opus-5-5",
    "claude-opus-5-6",
    "claude-sonnet-5-6",
  ]);
}

// Nothing to compare with: another body, no exchange rate, or no model with both prices.
const others: Array<JsonValue> = [
  null,
  "<html>",
  {},
  { data: { models: body.data.models } },
  { data: { ...body.data, display_fx: { rate: 0 } } },
  { data: { ...body.data, models: [body.data.models[0] ?? null, null, "x"] } },
];

for (const other of others) {
  assert.equal(parsePrices(other), undefined);
}

// To the last digit what the gateway charged for these two.
{
  const opus = { inputTokens: 5877, outputTokens: 3, costUSD: 0.023568 };
  const sonnet = { inputTokens: 5881, outputTokens: 3, costUSD: 0.011792 };

  near(yuanFor(0.023568, { "claude-opus-5-6": opus }, list), 0.035352);
  near(yuanFor(0.011792, { "claude-sonnet-5-6": sonnet }, list), 0.017688);
}

// Every kind of token has its own price, and an hour's cache write is not counted twice.
near(
  yuanFor(
    0.03004,
    {
      "claude-opus-5-6[1m]": {
        inputTokens: 10,
        outputTokens: 400,
        cacheReadInputTokens: 20_000,
        cacheCreationInputTokens: 3000,
        cacheCreationEphemeral1hInputTokens: 1000,
        costUSD: 0.03004,
        canonicalModel: "claude-opus-5-6",
      },
    },
    list,
  ),
  (10 * 6 + 400 * 30 + 20_000 * 0.3 + 2000 * 7.5 + 1000 * 12) / 1e6,
);

// A turn with a subagent on another model is the sum of both, whatever their ids look like. A model
// the list does not have costs what the ratio says.
{
  const usage = {
    "claude-opus-5-6": { outputTokens: 1000, costUSD: 0.02 },
    "claude-haiku-4-5-20251001": { outputTokens: 1000, costUSD: 0.005 },
    "claude-next-9": { outputTokens: 1000, costUSD: 0.1 },
  };

  near(yuanFor(0.125, usage, list), 0.03 + 0.0075 + 0.15);
  // The dollars of the record lead: a turn whose share could not be told counts nothing here too.
  assert.equal(yuanFor(0, usage, list), 0);
  near(yuanFor(0.25, usage, list), 2 * (0.03 + 0.0075 + 0.15));
}

// No usage, as on a turn stored before it was read, or usage without a figure.
near(yuanFor(2, undefined, list), 3);

near(yuanFor(2, { "claude-opus-5-6": { outputTokens: 5 } }, list), 3);

// What a stored turn turns into for the tab.
{
  const turn: TurnRecord = {
    at: 1,
    costUsd: 2,
    durationMs: 1,
    apiMs: 1,
    turns: 1,
    input: 1,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
  };

  const origin = "https://gateway.example:8443";
  const legacy = { ...turn, via: "gateway.example:8443" };
  const routed = { ...turn, via: "127.0.0.1:15721" };

  assert.deepEqual(paidTurn(turn, origin, list), { ...turn, costCny: 3 });
  assert.equal(paidTurn({ ...turn, costCny: 2.5 }, origin, list).costCny, 2.5, "kept as stored");
  assert.deepEqual(paidTurn(legacy, origin, list), { ...turn, costCny: 3 }, "the same gateway");
  assert.equal(legacy.via, "gateway.example:8443", "the stored record is not touched");
  assert.equal(paidTurn(routed, origin, list), routed, "another router");
  assert.equal(paidTurn(legacy, undefined, list), legacy);
}

// The book asks once for callers that come together, sends no login, asks again when that is due
// and not before, and keeps the last list through an answer that is none.
{
  const asked: Array<string> = [];
  let status = 200;

  const gateway = createServer((req, res) => {
    asked.push(`${req.method} ${req.url} ${req.headers.authorization}`);
    res.writeHead(status, { "content-type": "application/json" });
    res.end(status === 200 ? JSON.stringify(body) : "{}");
  });

  await new Promise<void>((resolve) => {
    gateway.listen(0, "127.0.0.1", resolve);
  });

  const address = gateway.address();

  assert.ok(address !== null && typeof address === "object");

  const origin = `http://127.0.0.1:${address.port}`;
  const book = new PriceBook();

  await book.refresh(undefined);
  assert.equal(book.list, undefined);
  assert.equal(asked.length, 0, "no account plugin, nobody to ask");

  await Promise.all([book.refresh(origin), book.refresh(origin)]);
  assert.deepEqual(book.list, list);
  await book.refresh(origin);
  assert.deepEqual(asked, ["GET /api/v1/model-plaza/prices undefined"]);

  const realNow = Date.now;

  try {
    const known = book.list;

    status = 500;
    Date.now = () => realNow() + 11 * 60_000;
    await book.refresh(origin);
    assert.equal(asked.length, 2, "ten minutes later");
    assert.equal(book.list, known);
    await book.refresh(origin);
    assert.equal(asked.length, 2, "a failed read is not tried again at once");

    gateway.close();
    gateway.closeAllConnections();
    Date.now = () => realNow() + 13 * 60_000;
    await book.refresh(origin);
    assert.equal(book.list, known, "a gateway that is gone takes nothing away");
  } finally {
    Date.now = realNow;
  }
}

console.log("prices ok");
