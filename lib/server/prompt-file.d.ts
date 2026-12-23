/** Whether Windows would refuse this command line for its length. */
export declare const overlong: (command: string, args: ReadonlyArray<string>, platform?: string) => boolean;
/**
 * `args` with every system prompt moved into a file in `dir` and its flag naming that file. A
 * prompt that cannot be written stays where it was: anywhere but on Windows it fits there too.
 */
export declare function promptsInFiles(args: ReadonlyArray<string>, dir: string): Array<string>;
