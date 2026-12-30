# Changelog

All notable changes to this project are documented here. The format loosely follows Keep a Changelog and the project uses semantic-ish `0.4.x` versioning while pre-1.0.

## [0.4.2] - 2026-12-30

### Added

- Public release metadata: MIT license, GitHub repository/homepage/bug links for `zzpufo/dsh-plan-usage-state`, npm package name `dsh-plan-usage-state`, and package topics.
- Full usage guide in `README.md`, plus `docs/PUBLISHING.md` for GitHub / npm / awesome-dsh-plugin publication steps.
- Community-facing display name: “火山方舟 Agent Plan 和 Qwen Token Plan 用量提示”.

### Changed

- Renamed package and DSH plugin identifiers from `dsh-provider-usage-bar` to `dsh-plan-usage-state` (slot id, module id, Cordis row, routes, environment variable, settings directory, docs and locale metadata).
- Settings now live in `~/.dsh/dsh-plan-usage-state/settings.json`; the environment override is `DSH_PLAN_USAGE_STATE_SETTINGS`.
- Documented Node.js 20+ as the prerequisite; `engines.node` is now `>=20` and the smoke test no longer relies on `import.meta.dirname` (Node 20.11+).

### Features in this release

- Sidebar card at the bottom of the DSH sidebar, directly above the profile area and below other sidebar entries.
- Follows the active session's model provider: DeepSeek balance + official pricing, Volcengine Ark Agent Plan (5-hour / 7-day / monthly windows), or Qianwen Token Plan (all windows returned by the CLI).
- Shows percentage-mode switch, reset/expiry countdowns, absolute remaining/used amounts, 15-second local countdown updates, and 30 s / 1 min / 5 min / 10 min refresh settings.
- DeepSeek balance uses DSH's built-in account service with no extra API key; local CLI data is read-only and credentials are never stored by the plugin.
