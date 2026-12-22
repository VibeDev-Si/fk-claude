import type { CliRelease } from "./cli-release.js";
/** Where an installation stands, as the client shows it. */
export interface CliStatus {
    state: "missing" | "installing" | "ready" | "failed" | "unsupported";
    version: string;
    /** Bytes to download, and how many have arrived. */
    bytes: number;
    received: number;
    /** For a person, when `state` is `failed` or `unsupported`. */
    problem?: string;
}
/** The package name's last part for this computer. An app built for Intel Macs runs on Apple's own
 *  chips too and then reports `x64`; Claude Code's Intel build does not run there. */
export declare function cliPlatform(platform?: string, arch?: string, cpu?: string): string;
/** What the installer takes besides its folder; the defaults are the real ones. */
interface InstallOptions {
    release?: CliRelease;
    platform?: string;
    sources?: ReadonlyArray<string>;
}
/** FK Claude's own copy of Claude Code under `root`: where it is, whether it is there, and putting
 *  it there. */
export declare class ClaudeProgram {
    /** The program's path, whether or not it is there yet. */
    readonly path: string;
    private readonly root;
    private readonly release;
    private readonly platform;
    private readonly sources;
    private running;
    private received;
    private problem;
    /** Name the program under `root`; nothing is fetched before `install`. */
    constructor(root: string, { release, platform, sources }?: InstallOptions);
    /** Where the installation stands now. */
    status(): CliStatus;
    /** Install it, or join the installation already running. Never rejects: `status` says how it
     *  ended. */
    install(): Promise<void>;
    /** One installation, with what went wrong kept in the words a person reads. */
    private attempt;
    /** The whole installation, in a folder of its own that is gone afterwards. */
    private fetchAndSettle;
    /** Download the package into `archive` from the first source that hands over the official file. */
    private fetchPackage;
    /** Remove what nobody needs: abandoned downloads, and every other version but the newest, which
     *  a Claude process started before the plugin was updated may still be running. */
    private tidy;
}
/** The program under `root`. One per folder, so a mount made again shows the installation the one
 *  before it started. */
export declare function claudeProgram(root: string): ClaudeProgram;
export {};
