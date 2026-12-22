/** Whether `token` is a VibeDev login, which expires and is renewed, rather than a gateway key. */
export declare const isLoginToken: (token: string) => boolean;
/** One request as the gateway will receive it. */
export interface RequestToSign {
    method: string;
    /** The path as sent. Its query is left out of what is signed. */
    path: string;
    body: Uint8Array;
    token: string;
    /** Milliseconds since the epoch. The gateway refuses a time more than five minutes off its own. */
    at: number;
}
/** The signature headers for one request. None for a gateway key: the gateway checks a signature
 *  only beside a login. */
export declare function signatureHeaders({ method, path, body, token, at, }: RequestToSign): Record<string, string>;
