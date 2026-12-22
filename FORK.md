# FK Claude (VibeDev fork)

FK Claude is VibeDev's fork of [dsh-oh-my-claude](https://github.com/lcestou/dsh-oh-my-claude) by lcestou, under the MIT License. The original copyright and license are preserved in LICENSE. It was forked from 1.8.1 and is published as `@vibedev-si/dsh-cc`.

## What differs

- The default provider runs on the VibeDev account, with a Claude Code and a config dir of its own. How that works is on [docs/vibedev.md](docs/vibedev.md), the code is in `src/vibedev/`, and `account: claude` in the plugin's config brings the upstream behaviour back.
- "Oh My Claude" reads **FK Claude**, the default provider name in the model picker included.
- Claude Code runs with the official SDK entrypoint `sdk-cli` in place of `dsh-oh-my-claude`, so it sends its own `claude-cli/<version> (external, sdk-cli)` User-Agent. The terminal's `/resume` picker hides such sessions; `claude --resume <session id>` opens them.
- The package name, the bundle row id (`dsh-cc`), and the repository links and metadata.

## Names kept from upstream

These hold or address data people already have, so a rename needs a migration: the state directory `~/.local/state/dsh-oh-my-claude`, the routes under `/dsh-oh-my-claude/*`, the MCP path and header names, the message source `plugin:dsh-oh-my-claude`, the persisted state keys and the provider id `claude-code`. The provider id is also why this plugin and dsh-oh-my-claude cannot be installed together.

## Moving to another Claude Code

`src/vibedev/cli-release.ts` pins the version and, for each platform, the checksum and size of the official npm package `@anthropic-ai/claude-code-<platform>`. For a new version, take both from npm; the size is the number after the slash:

```sh
v=2.1.355
for p in darwin-arm64 darwin-x64 linux-arm64 linux-x64 win32-arm64 win32-x64; do
  echo "$p $(npm view "@anthropic-ai/claude-code-$p@$v" dist.integrity --registry https://registry.npmjs.org)"
  curl -sL -r 0-0 -o /dev/null -D - "$(npm view "@anthropic-ai/claude-code-$p@$v" dist.tarball --registry https://registry.npmjs.org)" | grep -i '^content-range'
done
```

Before a release with a new version, check these against it, since each was measured on the pinned one:

- a turn, a tool call with an approval, and a dsh tool over MCP, on the VibeDev account;
- a session started on the version before goes on;
- the environment in `VibedevHost.isolation` (`src/vibedev/host.ts`) still keeps the login, the address and `~/.claude` of a Claude Code of the person's own out, and nothing contacts an Anthropic address: watch it through a logging proxy;
- `registry.npmmirror.com` has the version; it copies from npm with a delay;
- the gateway accepts the new version.
