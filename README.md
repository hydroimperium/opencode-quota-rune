# Quota for Rune

[![Release](https://github.com/hydroimperium/opencode-quota-rune/actions/workflows/release.yml/badge.svg)](https://github.com/hydroimperium/opencode-quota-rune/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**An OpenCode Desktop quota plugin for Rune:** subscription limits, balances, token usage, API cost, request counts and per-model / per-chat breakdowns in a native side panel and colored bottom strip.

It shows the subscription limits, balances, usage rows and usage analytics that
[`@slkiser/opencode-quota`](https://github.com/slkiser/opencode-quota) already reports inside
OpenCode. The old Electron quota UI no longer loads in **OpenCode Desktop 2.6+ (Rune)**, so this
small Psychoscript plugin draws a Rune-native view of the same local data. No external requests,
no browser automation, no telemetry.

## Features

- **Bottom strip** with compact mini progress bars and percentages for every limit row.
  - Green: more than 50% remaining
  - Amber: 20% to 50% remaining
  - Red: 20% or less remaining
- **Hover tooltips** on each strip item with the full provider, window and reset time.
- **Side panel** (`/quota` or click the strip) with full-width bars, reset countdowns,
  account labels and a manual **Refresh** button.
- **All connected providers** reported by `opencode-quota`, including non-percentage rows:
  balances, usage and status rows (when a provider returns them).
- **Expandable Usage analytics** card in the panel (click **Show**):
  - Selectable time ranges: **Today, 7d, 30d, 90d, All**.
  - Headline metrics for the selected range: **API cost**, **tokens** (with input/cache/output
    split), **requests** and **chats**; unpriced tokens are called out separately.
  - **Daily tokens bar chart** covering the selected range (up to the last 92 days, so the full
    90d range is always shown; for an older All history the latest 92 days are charted) with
    per-day tooltips for tokens and API cost.
  - **Models** breakdown sorted by tokens: each model's processed tokens, share of tokens
    (percentage), color marker and mini share bar; hover for provider, input/cache/output
    breakdown, API cost and unpriced tokens.
  - **By provider** breakdown with token share bars and cost.
  - **Chats** list showing all-time totals and bars for every top-level chat (archived included),
    with a compact 8-chat preview and a **Show all N chats** toggle for the full list. Sort chips
    switch between **Recent** (newest activity first), **Tokens** (most tokens first) and
    **Model** (grouped by dominant model, busiest groups first). Each chat row shows its model
    mix in percentages (top models inline, full mix on hover). Click any chat to load its
    detailed all-time usage: tokens, requests, API cost, full per-model percentage breakdown and
    unpriced share.
  - Chat totals and sorting use each chat's usage report totals, not the session-list counters
    (which can lag behind). Per-chat reports load lazily for the 8-chat preview, and in the
    background for all chats when sorting by **Tokens** or **Model**; model colors stay consistent
    between the aggregate **Models** list and chat details.
  - Local times use the app's timezone (`Updated at` matches the PC clock).
- **English UI by default**, no browser automation, no external network requests, no file or
  credential access. All data comes from the local OpenCode server: the
  `slkiser.opencode-quota` RPC and the local session list.
- **Responsive**:
  - The bottom strip switches to a denser layout on smaller windows and wraps cleanly instead
    of clipping or deforming.
  - The panel scrolls when content is taller than the window and is available in the narrow
    window's **More** drawer.
  - Layout uses logical points, so high-DPI displays scale correctly.

## Requirements

- **OpenCode Desktop 2.6.0 or newer** (Rune build, plugin contract 1.20+; tested on 2.6.0).
- [`@slkiser/opencode-quota`](https://github.com/slkiser/opencode-quota) installed in OpenCode
  and at least one provider connected/logged in there. This plugin is a UI bridge only; it does
  not log in to providers or fetch quotas itself.

## Installation

1. Download the latest release archive from the [Releases](https://github.com/hydroimperium/opencode-quota-rune/releases)
   page (`quota-rune-<version>.zip` for Windows, `quota-rune-<version>.tar.gz` for macOS/Linux).
2. Extract the `quota-rune` folder into Rune's plugins directory for your channel:

   | Platform | Stable channel |
   | --- | --- |
   | Windows | `%APPDATA%\rune-opencode.stable\plugins\quota-rune` |
   | macOS | `~/Library/Application Support/rune-opencode.stable/plugins/quota-rune` |
   | Linux | `${XDG_DATA_HOME:-~/.local/share}/rune-opencode.stable/plugins/quota-rune` |

   Beta and dev channels use `rune-opencode.beta` and `rune-opencode` instead of
   `rune-opencode.stable`.
3. Restart OpenCode Desktop. When prompted **Enable plugin "Quota for Rune"?**, review the
   single requested capability (`server-write`: send calls to the local OpenCode server so it
   can ask the quota plugin for its snapshot) and accept.
4. Click **Limits** in the bottom strip or run `/quota`.

The plugin folder is plain source: `plugin.toml`, `init.js` and `lib.js` (plus this README and
license). No build step and no dependencies are required.

## Usage

- **Bottom strip**: always visible when quota data is available. Click it to open the panel;
  hover a bar or percentage to see the full label and reset time.
- **Panel**: click **Refresh** to force a provider refresh and reload usage. Data auto-refreshes
  every 30 seconds in the background.
- **Usage analytics**: open the panel and click **Show** on the **Usage analytics** card. Pick a
  range (**Today / 7d / 30d / 90d / All**) to update metrics, chart, **Models** and **By provider**
  breakdowns. The **Chats** list shows all root chats with all-time totals and model percentages
  per chat; use the **Recent / Tokens / Model** chips to sort, **Show all N chats** to expand the
  8-chat preview, and click a chat to see its complete per-model breakdown. Per-chat reports load
  in the background with a 4-request concurrency limit; **Tokens** and **Model** sorting load
  reports for all chats so totals and grouping are accurate.
- **Command**: `/quota` opens the panel, as does the command palette entry
  **Quota: subscription limits**.
- **Narrow window**: open **More** → **Limits**.

Provider order, hidden rows and connected accounts come from `opencode-quota` and its own
settings. This plugin does not read or modify your OpenCode configuration files.

## Privacy and permissions

- The plugin declares only one privilege: `server-write`.
- It calls only local OpenCode server endpoints on this machine:
  - `slkiser.opencode-quota` RPC: `snapshot`, `refresh`, `usage` (selected range; `session`
    for an individual chat).
  - `GET /api/session` to list all root chats and their totals for the **Chats** section.
- It does not open a browser, make HTTP requests, read files, inspect credentials, or touch
  secrets.
- Chat titles and account labels are displayed only inside the local panel; nothing is sent
  anywhere or saved by this plugin.

## Limitations

- OpenCode Desktop 2.6+ (Rune) only. It is not a terminal TUI plugin and does not work in legacy
  Electron builds (2.5.x and earlier).
- Requires `@slkiser/opencode-quota` with at least one configured provider. Rows, prices and
  token attribution are only as accurate as the data that plugin returns.
- The chat list is capped at the first 1000 root sessions (see the shortcut comment in
  `init.js`); pagination can be added if local history exceeds that.
- **All** charts show at most the latest 92 days to keep the panel readable. Unpriced models show
  `$0.00` API cost and a clearly marked unpriced-token notice.

## Development

```sh
node --test
node --check init.js
node --check lib.js
```

To try local changes without installing:

```sh
opencode-desktop --plugin-dir /path/to/opencode-quota-rune --plugin-hot
```

The plugin files are in the repository root:

- `plugin.toml` — manifest (`id = "quota-rune"`, version, capability).
- `init.js` — Rune window half: RPC client, panel, bottom strip, polling.
- `lib.js` — pure snapshot normalization, formatting, thresholds, sorting and chart helpers.
- `test/lib.test.js` — Node test suite.

The release workflow builds and attaches the archives when a `v*` tag is pushed. Bump the
version in `plugin.toml` and `CHANGELOG.md` before tagging.

## License

MIT — see [LICENSE](LICENSE).
