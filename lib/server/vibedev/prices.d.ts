import type { TurnRecord } from "../adapter/turn.js";
import type { JsonValue } from "../dsh.js";
import type { ModelUsage } from "../process.js";
/** Yuan for a million tokens of one model, by the kind of token. */
interface ModelPrice {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    /** A cache write that is kept for an hour instead of five minutes. */
    cacheWriteHour: number;
}
/** The part of the gateway's price list that Claude Code's models need. */
export interface PriceList {
    /** Yuan to the dollar: the rate the gateway's own pages compare the two prices at. */
    rate: number;
    /** Yuan here for a dollar at the official price, for usage known only by its dollars. */
    perDollar: number;
    models: ReadonlyMap<string, ModelPrice>;
}
/**
 * The Claude rows of the gateway's price list. Undefined when the body is not one, or lacks the
 * exchange rate or a model that names both prices: there is nothing to compare with then.
 */
export declare function parsePrices(body: JsonValue): PriceList | undefined;
/**
 * Yuan for a turn whose official price is `costUsd`. `usage` is what the turn used, by model, its
 * subagents included; it sets how many yuan a dollar of this turn is, so the two figures always
 * speak of the same work. Without it, as on turns stored before it was read, the list's own ratio
 * stands in.
 */
export declare function yuanFor(costUsd: number, usage: Readonly<Record<string, ModelUsage>> | undefined, list: PriceList): number;
/**
 * A stored turn as it stands on the VibeDev account of the gateway at `origin`. One that
 * dsh-oh-my-claude sent to that gateway is marked as a router's (`via`), and is paid for like any
 * other; one stored without its yuan gets them here.
 */
export declare function paidTurn(turn: TurnRecord, origin: string | undefined, list: PriceList): TurnRecord;
/** The gateway's price list as last read, and when to ask for it again. */
export declare class PriceBook {
    /** Undefined until a read went well. After that it stays, however the next reads go. */
    list: PriceList | undefined;
    private until;
    private reading;
    /** Ask the gateway at `origin` for its prices when that is due. Never rejects: whoever waits for
     *  it looks at `list` afterwards. */
    refresh(origin: string | undefined): Promise<void>;
    /** One request to the gateway; rejects when it cannot be reached. */
    private read;
}
export {};
