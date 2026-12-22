/** One credential for the gateway, and how to say that the gateway refused it. */
export interface GatewayCredential {
    token: string;
    reject: () => Promise<void>;
}
/** What the relay asks of the mount it runs for, asked again for every request. */
export interface RelayUpstream {
    /** The gateway's origin, or undefined while no VibeDev account plugin is mounted. */
    origin: () => string | undefined;
    credential: (origin: string) => Promise<GatewayCredential | undefined>;
    /** Whether a VibeDev account is signed in. Asked only when there is no credential, to tell
     *  "signed out" from "no token at this moment", which Claude should retry. */
    signedIn: () => Promise<boolean>;
    log: (level: "info" | "warn", msg: string) => void;
}
/** What a Claude process is given to reach the relay. */
export interface RelayAddress {
    baseUrl: string;
    /** The local value. It opens this relay and nothing else. */
    key: string;
}
/**
 * Start the relay that keeps its port in `file`, or take over the one already running in this
 * process: from here on its requests are answered through `upstream`.
 */
export declare function startRelay(file: string, upstream: RelayUpstream): Promise<RelayAddress>;
