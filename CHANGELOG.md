# Changelog

## [1.5.1] - 2026-12-18

### Fixed

- **Chat tokens and sorting** now prefer each chat's quota usage report total instead of the
  `/api/session` list counters, which can lag behind actual usage. Rows, token bars, tooltips,
  **Tokens** sorting and **Model** grouping all use the same processed-token total; session
  counters remain only as a fallback while a report loads.
- **Tokens** and **Model** sorting load usage reports for all chats in the background; switching
  back to **Recent** or collapsing the list drops pending report loads that are no longer needed.

### Tests

- Added `chatTokens` unit coverage for report overrides, fallbacks and negative values, plus
  sorting by report totals. Suite: 23/23 passing.

## [1.5.0] - 2026-12-18

### Added

- **Chat sorting** chips under **Chats**: **Recent** (default, newest activity first),
  **Tokens** (most processed tokens first) and **Model** (grouped by dominant model with the
  busiest model groups first, chats sorted by tokens inside each group).
- Per-chat model reports are invalidated and reloaded when a chat gets new activity, so token
  counts and model mixes no longer go stale during background refresh.

### Fixed

- **Daily tokens chart** now covers the full selected range (up to 92 days) instead of cutting
  90d and All to the last 30 days, with tighter bar gaps on long ranges.
- Chart data is sorted by date, rejects malformed dates and clamps negative token counts;
  provider shares fall back to totals when a provider row omits `tokenShare`.
- Forced chat report refreshes queued behind an in-flight request run as soon as it finishes;
  removed chats are cleaned from the report cache.
- `formatCompact` rounds values near unit thresholds correctly (`999,999` → `1M` instead of
  `1000K`).
- Stable per-model colors are shared between aggregate **Models** and chat details, including
  the leading dot in each chat's model mix.

### Tests

- Added unit coverage for compact carry promotion, chart sorting/truncation/sum parity, chat
  sorting modes (recent, tokens, model with fallback), provider share fallback and input
  immutability. Suite: 22/22 passing; daily sums verified against live reports for every range.

## [1.4.0] - 2026-12-17

### Fixed

- The **Chats** list no longer stops at 8 recent conversations. It loads the complete root-chat
  history from `/api/session` (including archived chats) and shows the total in the header.
- The list keeps a compact 8-chat preview by default with a **Show all N chats** /
  **Show recent 8** toggle, so the panel stays readable with hundreds of chats.

### Changed

- Per-chat model reports are loaded lazily through a 4-request concurrency queue for visible
  chats only (preview or expanded list), avoiding a burst of RPC calls when history is large.
  Collapsing the list drops pending queue entries; cached reports stay available.
- Manual **Refresh** still re-fetches visible chat reports and clears a selected chat that is no
  longer in the session list.

## [1.3.0] - 2026-12-17

### Added

- **Models** breakdown for the selected usage range: each used model gets its token total,
  share of processed tokens, color marker, mini share bar and a tooltip with provider,
  token-type breakdown, API cost and unpriced tokens.
- Per-chat model percentages in the **Chats** list, backed by cached local session usage
  reports; each chat row shows its top models with shares (hover for the full mix).
- Selected chat detail now lists every model used in that chat with tokens and share bar,
  alongside the chat's tokens, requests and API cost.
- New pure helpers in `lib.js` (`formatShare`, richer `usageAnalytics` model data) with tests
  for model shares, duplicate model ids across providers, zero-token filtering and breakdowns.

### Changed

- Models are sorted by token consumption and zero-token report rows are hidden to keep the
  panel compact.
- Chat model summaries are prefetched when analytics opens and refreshed on manual Refresh;
  requests are cached per session id to avoid repeated RPC traffic.
- Daily chart shows a single date label when the range has only one day.

## [1.2.0] - 2026-12-17

### Added

- Expandable **Usage analytics** card in the side panel.
- Selectable usage ranges: **Today, 7d, 30d, 90d, All**.
- Range metrics: API cost, processed tokens with input/cache/output split, requests and chats,
  plus unpriced-token note.
- Daily tokens bar chart with per-day tooltips, provider share breakdown, and a recent **Chats**
  list with per-session totals.
- Click a chat to load its detailed usage (tokens, requests, API cost, top models).
- Local-time display via Rune `I18n.Date`, fixing the 3-hour offset in `Updated at`.

### Changed

- Usage loading is range-aware and cancels/ignores stale responses when switching ranges.
- Session list and chat detail requests are cached in the window state and refreshed with the
  panel's Refresh action.
- Responsive analytics layout: range chips wrap, metric tiles share width, and charts scale to
  the panel width.

## [1.1.0] - 2026-12-17

First public release.

### Added

- Native Rune Desktop panel (`Limits`) and colored bottom strip for all providers and rows
  returned by `@slkiser/opencode-quota`.
- Mini progress bars in the bottom strip with green/amber/red thresholds (50% / 20%).
- Hover tooltips with full window name and reset countdown.
- Support for quota/budget percentages plus balance, usage and status rows.
- **Today in OpenCode** card: processed tokens, request count and API cost from the local
  OpenCode history RPC (`usage`, range `today`).
- English UI, responsive strip density/wrapping, scrollable panel and narrow-window **More**
  drawer entry.
- Manual refresh, 30-second background refresh and error callout.
- Node test suite and tag-triggered release workflow.

### Changed

- UI bridge moved to a standalone local plugin with no browser, network, filesystem or
  credential access; only `server-write` is requested for the local quota RPC.

## [1.0.0] - 2026-12-17

- Initial private prototype that restored the quota bottom strip and panel after OpenCode
  Desktop 2.6 (Rune) stopped loading the legacy Electron GUI bundle.
