/** One platform's official npm package, `@anthropic-ai/claude-code-<platform>`. */
export interface CliPackage {
    /** The registry's `dist.integrity`: what the download has to hash to. */
    integrity: string;
    /** The size of the download. */
    bytes: number;
}
/** A release: its version and the packages it can be installed from, by platform. */
export interface CliRelease {
    version: string;
    packages: Readonly<Record<string, CliPackage>>;
}
export declare const CLI_RELEASE: CliRelease;
