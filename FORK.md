# FK Claude (VibeDev fork)

FK Claude is a VibeDev fork of [dsh-oh-my-claude](https://github.com/lcestou/dsh-oh-my-claude)
by lcestou, under the MIT License. The original copyright and license are preserved in LICENSE.

This fork currently changes:

- user-visible branding from "Oh My Claude" to **FK Claude** (including the default provider name
  shown by the model picker);
- the child entrypoint from `dsh-oh-my-claude` to the official SDK value `sdk-cli`, so Claude Code
  CLI sends its official `claude-cli/<version> (external, sdk-cli)` User-Agent;
- repository links and package metadata to point at VibeDev-Si/fk-claude.

Internal identifiers deliberately remain unchanged for this first pass: package name
`dsh-oh-my-claude`, plugin name, state directory `~/.local/state/dsh-oh-my-claude`, routes under
`/dsh-oh-my-claude/*`, MCP path/header names and persisted state keys. Renaming those requires a
migration and should not be mixed into the branding change.
