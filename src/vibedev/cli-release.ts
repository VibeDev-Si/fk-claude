// The Claude Code release FK Claude runs. Pinned, so everyone runs the one its requests were checked
// with against the gateway, and an update arrives with a plugin release. FORK.md says how to move to
// another one.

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

export const CLI_RELEASE: CliRelease = {
  version: "2.1.355",
  packages: {
    "darwin-arm64": {
      integrity:
        "sha512-ISdNLMtRsLcnl7UAvXSjQNzMf7Zbl6U6bHNPFeGc36FY73GjFMuddNB25Nwm5YNOb7rkttO/3jzqhFRGRRw8Ag==",
      bytes: 160_521_649,
    },
    "darwin-x64": {
      integrity:
        "sha512-jZlRYODpaazONy7SpzXKUgBiLgJcXHzoyf696PS2Lkmw16mOaVNdOqI5kFrUT/4Fh/g+kf91l7GKHHog+5e+HA==",
      bytes: 159_626_946,
    },
    "linux-arm64": {
      integrity:
        "sha512-gNPofWp8akdE9/EkbIW+KE+Ib1lLcmmFZ0DatuU1LU4JxlPlVY8omN4Oxq/JfhqzUgCao64spdrxzQCP3jqxag==",
      bytes: 170_239_466,
    },
    "linux-x64": {
      integrity:
        "sha512-CSrXimA9mQr3AwlocgHq2Z0lIgEx23ISql434RXyrbVCVShcg5UWKJc0whjK9r5rrqsnTHjNV8lUPGOm6u+tjQ==",
      bytes: 165_695_751,
    },
    "win32-arm64": {
      integrity:
        "sha512-4+2WmXAsIcMwoLFdHmE3PNedcHAsLCmxk+VIX/CBix7mvG1LdDzOo9QECRAnUfMdOH52wPRcf+7698Mc9/yflQ==",
      bytes: 169_688_743,
    },
    "win32-x64": {
      integrity:
        "sha512-at4E9QCpyNIKHVGQaMSfF/vRqMBvYmGGJvbS3QCBhNERi7WD8ACch9WwEgA2im2AQBnBM/UJ+8gC/aQT1yETkA==",
      bytes: 168_588_641,
    },
  },
};
