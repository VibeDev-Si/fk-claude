export interface VibedevKeySummary {
    configured: boolean;
    hint?: string;
}
/** Where the saved key lives: a file of its own, so the boolean/number hints store never sees it. */
export declare const vibedevKeyFile: () => string;
/** Last four characters only: enough to tell two keys apart without echoing the secret. */
export declare function vibedevKeyHint(key: string): string;
/** The stored key, or undefined when there is none (or the file cannot be read/parsed). */
export declare function readVibedevApiKey(file?: string): Promise<string | undefined>;
/** What the Settings UI may display: whether a key is stored and a masked hint, never the key. */
export declare function vibedevApiKeySummary(file?: string): Promise<VibedevKeySummary>;
/** Save a replacement key atomically with owner-only permissions. */
export declare function setVibedevApiKey(key: string, file?: string): Promise<void>;
/** Drop the override and go back to the VibeDev account credential. */
export declare function clearVibedevApiKey(file?: string): Promise<void>;
