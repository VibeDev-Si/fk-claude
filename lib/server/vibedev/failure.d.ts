/** Whether `text` is Claude Code reporting an error answer. */
export declare const reportsApiError: (text: string) => boolean;
/** Claude Code's `message` about an error answer in the words a person needs: the relay's own
 *  sentence alone, or what the gateway said, named as the gateway's. Any other message as it is. */
export declare function vibedevFailure(message: string): string;
