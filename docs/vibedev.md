# On your VibeDev account

FK Claude on this computer runs on the VibeDev account you are signed in to in the app. There is no Claude login, no API key, and nothing to install by hand. This page says how that works, what it hides, and how to run your own Claude Code instead. The other pages describe the plugin as a whole; where they speak of the Claude login or `~/.claude`, read this one.

## Its own Claude Code

The first time you pick an FK Claude model, a window offers to install Claude Code for it: about 160 MB to download and 340 MB on disk. The file is Anthropic's official npm package, fetched from npm's mirror in China (`registry.npmmirror.com`) or from npm itself when the mirror fails, and thrown away unless it matches the checksum this plugin ships. Put the window away and a line above the composer keeps an Install button; Settings → FK Claude has one too.

Everything is in one folder, `~/.vibedev-app/claude-code` in VibeDev (`claude-code` under `$DSH_HOME` in general):

| Path | What it is |
|---|---|
| `<version>/` | The program. The version before it stays until the next update, for a Claude that is still running it |
| `config/` | Its config dir: `settings.json`, transcripts, memory, skills, plugins, MCP servers |
| `relay.json` | The local address described below, readable only by you |

A Claude Code you installed yourself is neither used nor changed: not the program, not its login, not `~/.claude`, not the `ANTHROPIC_*` and `CLAUDE_*` variables of your shell. So your own global memory, skills, MCP servers and settings are not in FK Claude either; add what you want there from the panel.

The one thing FK Claude reads in `~/.claude` is its conversations. The Restore tab lists them beside its own, and going on with one here copies it into FK Claude's folder first, so yours stays as it was.

What a project folder brings (`CLAUDE.md`, `.claude/`, `.mcp.json`) is read as usual, but no settings file can name another address or login.

The version is pinned. Everyone runs the one the plugin was tested with, and a new one comes with a plugin release.

Two settings differ from Claude Code's defaults. Both are ordinary entries in `config/settings.json`, written once and yours to change, and both hold in [engine mode](panel.md#claude-as-dshs-engine) too, which reads nothing else from that file:

- `autoCompactWindow: 1000000`. A model with a million-token window uses all of it, where Claude Code would compact at 400,000. A model with a smaller window compacts at its own. The panel's Tune tab changes it.
- `skipWebFetchPreflight: true`. Before it reads a web page, Claude Code asks `api.anthropic.com` whether the site is on a blocklist, and reads nothing when it gets no answer, as from mainland China. FK Claude does not ask. You still approve each page.

## How a request travels

Claude Code → a local address of this plugin → the VibeDev gateway.

A VibeDev login is renewed every hour, and a running `claude` cannot be handed a new one. So the plugin listens on `127.0.0.1`, gives Claude that address and a random local value for its whole life, and puts the current login on each request as it passes. The login never enters Claude's environment. A request without the local value is refused, and only `/v1/messages` and `/v1/messages/count_tokens` are passed on. The port is kept across restarts, so a Claude that outlives dsh finds it again.

Each request is signed with the login it carries (`X-VibeDev-Kid`, `X-VibeDev-Ts`, `X-VibeDev-Sign`; the rule is in `src/vibedev/sign.ts`). That is how the gateway tells an FK Claude request from any other.

When something fails, the message says what to do:

| What happened | What Claude Code does |
|---|---|
| Signed out of VibeDev, or the login was refused twice | Stops at once. Sign in, then send again |
| The login could not be renewed just now, or the network is down | Tries again by itself, then reports it |
| The gateway refused the request (403) | Stops at once, with the gateway's own reason |

A VibeDev key saved under Settings → FK Claude is used instead of the account, and its requests are not signed. Clear it to go back to the account.

## What is not shown

These act on a Claude login or on a Claude Code of your own, so they are left out on the VibeDev account: Log in, Log out and Add account, plan usage and its notices, Claude Code updates, `claude doctor` and `/doctor` (its advice is to uninstall the Claude Code it does not know, which is yours), and the switches for a first-party proxy and the terminal mirror.

An SSH box runs the `claude` and the login of that machine, as described in [Remote boxes and accounts](remote.md). Nothing on this page applies to it.

## Your own Claude Code instead

Set `account: claude` on the plugin's row in the profile's `cordis.patch.yml`, then restart:

```yaml
- id: dsh-cc
  name: '@vibedev-si/dsh-cc'
  config:
    account: claude
```

FK Claude then runs the `claude` on your `PATH`, with your Claude login and `~/.claude`, and everything above is back on screen.

## Coming from dsh-oh-my-claude

Both plugins register the provider `claude-code`, so only one can run at a time. A VibeDev that has FK Claude built in keeps it off while dsh-oh-my-claude is installed: uninstall dsh-oh-my-claude on the Plugins page and restart VibeDev, and FK Claude takes over. Otherwise remove one before you add the other. In a terminal, with the app closed, that is on macOS:

```sh
APP=/Applications/VibeDev.app/Contents/Resources/runtime/cli/bin/vibedev-app
"$APP" plugin --profile desktop remove dsh-oh-my-claude
"$APP" plugin --profile desktop add @vibedev-si/dsh-cc
```

Your sessions go on, on the current name of their model and with the effort they had. The first turn of an old one copies its transcript from `~/.claude/projects` into FK Claude's folder; the original stays where it is. From then on its turns are written only here, so after going back to dsh-oh-my-claude, Claude no longer knows the turns you made with this plugin, though dsh still shows them.

A row for `oh-my-claude` in the profile's `cordis.patch.yml` does nothing while that plugin is not installed, and counts again when you go back. Its `command`, `spawn`, `titleModel` and `customModels` are not needed here.
