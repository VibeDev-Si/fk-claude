import { isJsonValue, isRec, numberValue, stringOf } from "../decode.js";
/** Where the gateway publishes its prices. */
const PRICES_PATH = "/api/v1/model-plaza/prices";
/** How long a list is used before the gateway is asked again, and how soon after a failed read. */
const FRESH_MS = 10 * 60_000;
const RETRY_MS = 60_000;
/** One model's prices, or undefined for one that is not sold by the token in yuan. */
function priceOf(pricing) {
    if (!isRec(pricing) || pricing.currency !== "CNY" || pricing.unit !== "token") {
        return undefined;
    }
    const input = numberValue(pricing.input_per_million);
    const output = numberValue(pricing.output_per_million);
    if (input === undefined || output === undefined) {
        return undefined;
    }
    // Where the list names no price for cached tokens, the gateway bills them as plain input.
    const cacheWrite = numberValue(pricing.cache_write_per_million) ?? input;
    return {
        input,
        output,
        cacheRead: numberValue(pricing.cache_read_per_million) ?? input,
        cacheWrite,
        cacheWriteHour: numberValue(pricing.cache_write_1h_per_million) ?? cacheWrite,
    };
}
/**
 * The Claude rows of the gateway's price list. Undefined when the body is not one, or lacks the
 * exchange rate or a model that names both prices: there is nothing to compare with then.
 */
export function parsePrices(body) {
    const data = isRec(body) && isRec(body.data) ? body.data : {};
    const rate = isRec(data.display_fx) ? numberValue(data.display_fx.rate) : undefined;
    const models = new Map();
    let perDollar = 0;
    for (const row of Array.isArray(data.models) ? data.models : []) {
        const id = isRec(row) ? stringOf(row.id) : undefined;
        if (!isRec(row) || id === undefined || !id.startsWith("claude-")) {
            continue;
        }
        const price = priceOf(row.pricing);
        if (price === undefined) {
            continue;
        }
        models.set(id, price);
        const official = isRec(row.official) ? row.official : {};
        const dollars = official.currency === "USD" ? numberValue(official.input_per_million) : 0;
        // The dearest model here decides, so an estimate never shows a better deal than there is.
        if (dollars !== undefined && dollars > 0) {
            perDollar = Math.max(perDollar, price.input / dollars);
        }
    }
    return rate === undefined || rate <= 0 || perDollar <= 0
        ? undefined
        : { rate, perDollar, models };
}
/** The id the price list has for a model of Claude Code's: no window suffix and no release date. */
const listedId = (id) => id.replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, "");
/** Yuan for the tokens of one model, or for its dollars when the list does not have the model. */
function yuanOf(id, used, list) {
    const price = list.models.get(listedId(used.canonicalModel ?? id));
    if (price === undefined) {
        return (used.costUSD ?? 0) * list.perDollar;
    }
    const hour = used.cacheCreationEphemeral1hInputTokens ?? 0;
    const writes = Math.max(0, (used.cacheCreationInputTokens ?? 0) - hour);
    return (((used.inputTokens ?? 0) * price.input +
        (used.outputTokens ?? 0) * price.output +
        (used.cacheReadInputTokens ?? 0) * price.cacheRead +
        writes * price.cacheWrite +
        hour * price.cacheWriteHour) /
        1_000_000);
}
/**
 * Yuan for a turn whose official price is `costUsd`. `usage` is what the turn used, by model, its
 * subagents included; it sets how many yuan a dollar of this turn is, so the two figures always
 * speak of the same work. Without it, as on turns stored before it was read, the list's own ratio
 * stands in.
 */
export function yuanFor(costUsd, usage, list) {
    let yuan = 0;
    let dollars = 0;
    for (const [id, used] of Object.entries(usage ?? {})) {
        yuan += yuanOf(id, used, list);
        dollars += used.costUSD ?? 0;
    }
    return costUsd * (dollars > 0 ? yuan / dollars : list.perDollar);
}
/**
 * A stored turn as it stands on the VibeDev account of the gateway at `origin`. One that
 * dsh-oh-my-claude sent to that gateway is marked as a router's (`via`), and is paid for like any
 * other; one stored without its yuan gets them here.
 */
export function paidTurn(turn, origin, list) {
    const { via, ...paid } = turn;
    if (via !== undefined && (origin === undefined || via !== new URL(origin).host)) {
        return turn;
    }
    return { ...paid, costCny: turn.costCny ?? yuanFor(turn.costUsd, undefined, list) };
}
/** The gateway's price list as last read, and when to ask for it again. */
export class PriceBook {
    /** Undefined until a read went well. After that it stays, however the next reads go. */
    list;
    until = 0;
    reading;
    /** Ask the gateway at `origin` for its prices when that is due. Never rejects: whoever waits for
     *  it looks at `list` afterwards. */
    refresh(origin) {
        if (origin === undefined || Date.now() < this.until) {
            return this.reading ?? Promise.resolve();
        }
        this.until = Date.now() + RETRY_MS;
        this.reading = this.read(origin)
            .catch(() => { })
            .finally(() => {
            this.reading = undefined;
        });
        return this.reading;
    }
    /** One request to the gateway; rejects when it cannot be reached. */
    async read(origin) {
        const reply = await fetch(new URL(PRICES_PATH, origin), {
            signal: AbortSignal.timeout(10_000),
        });
        if (!reply.ok) {
            return;
        }
        const body = await reply.json();
        const list = isJsonValue(body) ? parsePrices(body) : undefined;
        if (list !== undefined) {
            this.list = list;
            this.until = Date.now() + FRESH_MS;
        }
    }
}
//# sourceMappingURL=prices.js.map