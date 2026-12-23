/** The session ids of one config folder. What they are made from is kept in that folder, beside the
 *  device id, so whoever empties it starts over with both. */
export declare class SessionIds {
    private readonly file;
    private readonly claudeJson;
    private readonly queue;
    private held;
    /** Name the two files in `configDir`; nothing is read before an id is asked for. */
    constructor(configDir: string);
    /** Every id the conversation of a dsh session has had here, the one in use first. */
    of(sessionId: string): Array<string>;
    /** Make the ids in use those of the device id Claude Code sends now. Awaited before a conversation
     *  is started or gone on with. */
    settle(): Promise<void>;
    /** What the folder keeps, or undefined before the first conversation. */
    private stored;
    /** A hash of the device id in Claude Code's own file: empty when it has yet to make one, undefined
     *  when the file cannot be read just now, which says nothing about the device. */
    private device;
}
/** The session ids of the config folder `configDir`. */
export declare function sessionIdsAt(configDir: string): SessionIds;
/** Every id a dsh session's Claude transcript can be under, the one in use first (`claudeIdOf`):
 *  those it has had on the VibeDev account, the one made from dsh's id alone (FK Claude's too, up to
 *  0.1.3), and dsh's own, for a session opened from a Claude Code transcript. */
export declare const transcriptIds: (sessionId: string, claudeIdOf: (id: string) => string) => Array<string>;
