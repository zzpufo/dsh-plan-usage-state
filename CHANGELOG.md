# Changelog

All notable changes to this project are documented here. The format loosely follows Keep a Changelog and the project uses semantic-ish versioning while pre-1.0.

## [0.6.1] - 2026-12-31

### Added

- **DeepSeek 预估消费“每月起算日”设置**：可在统一设置页或快捷设置中把每月起算日设为 1–31 的整数，默认 1（自然月）。例如设为 26 时，“本月”统计周期为每月 26 日 00:00 至下月 25 日 00:00（北京时间）；按日历月实际天数计算，短月自动取月末（设为 31 时，2 月从 28/29 日起算），不使用固定 31 天窗口。
- 起算日设置仅影响 DeepSeek 预估消费的“本月”；今日、本周窗口以及千问、火山方舟的官方月周期保持原有口径（官方周期以接口返回的重置时间为准）。

### Changed

- 修改“每月起算日”后，客户端共享设置刷新信号会触发 DeepSeek 快照重新拉取；Host 会失效 DeepSeek 快照缓存，并用版本号防止旧月份的在做请求回写缓存。
- 解析缓存签名加入月份起算日，切换起算日后自动重新计算当月预估消费；文档同步更新（README、USAGE、TROUBLESHOOTING、PUBLISHING、locale）。

### Verified

- `node --check` 检查 `index.js`、`spend.js`、`client.js`、`settings.js`、`test/smoke.mjs`；`node test/smoke.mjs` 全部 PASS，新增设置默认值/保存/非法值校验、自然月与自定义起算日边界、短月 28/29/30/31 日取月末、起算日缓存签名与客户端静态断言。

## [0.6.0] - 2026-12-31

### Added

- **统一插件设置页**：在“设置 → 插件 → 用量提示”的 bundle 详情页内增加独立设置区（注册 `plugins.bundle.config`），统一管理通用显示、DeepSeek 预估消费和 Qwen 推荐限额；左下角卡片保留紧凑快捷设置，并新增“更多设置（打开插件管理）”入口，与详情面板、设置页共享同一份设置状态。
- **推荐限额进度条**：把旧的 DeepSeek 日/周/月绝对金额阈值改为“一个月推荐限额 + 日/周比例”（默认月限额为空、日 20%、周 50%），日/周限额按“月推荐限额 × 比例”折算；Qwen 日/周/月使用节奏条改称“日推荐限额 / 周推荐限额 / 月推荐限额”（日/周默认占月额度 15% / 35%，月条对应官方月额度）。进度条宽度固定按 0–100% 封顶，超出时仅数字显示实际比例；推荐限额仅作静默提醒，不拦截调用、不发送通知。
- 显示周期可选择：DeepSeek 可选今日 / 本周 / 本月，Qwen 可选日推荐限额 / 周推荐限额 / 月推荐限额；设置保存到本机 `settings.json`，并自动把旧版 `spendLimitToday` / `spendLimitWeek` 按旧月限额折算为日/周比例。

### Changed

- 将“阈值金额 / 参考阈值 / 使用节奏”等易误解为官方限额的界面与文档措辞统一改为“推荐限额”“进度”，明确 DeepSeek 预估消费非官方账单、Qwen 日/周推荐限额不是官方日/周额度。
- 设置校验只接受 `spendLimitMonth`、`spendDayPct`、`spendWeekPct` 等新字段，拒绝旧绝对金额字段与超范围比例；保留 `0 < 比例 <= 100` 校验。
- 故障排查文档补充升级到 0.6.x 后若 Host 仍加载旧版代码、保存时提示“未知设置项：spendDayPct / spendWeekPct”的处理方式：需完全重启 DSH；仅刷新页面只更新客户端。
- 文档同步汇总围绕各自 CLI 的 Token Plan / Agent Plan 订阅用量提示的可扩展方向，见 [docs/ROADMAP.md](./docs/ROADMAP.md)；其他平台仅作未来候选标记，本版本不接入。

### Verified

- `node --check` 检查 `index.js`、`spend.js`、`client.js`、`settings.js`、`test/smoke.mjs`；`node test/smoke.mjs` 全部 PASS（含设置迁移、推荐限额折算、超过 100% 封顶、统一设置页静态断言）。

## [0.5.0] - 2026-12-31

### Added

- **DeepSeek 预估消费（今日 / 本周 / 本月）**：在 DeepSeek 侧栏卡片余额下方增加轻量的预估消费行，并在详情面板增加“预估消费（非官方账单）”区块，展示三个自然周期的预估金额、token 与调用次数；明细包含缓存命中/未命中/写入与输出 token 拆分、空档/高峰计价说明，以及未定价模型和读取失败文件提示。
- 按本机 `~/.dsh/sessions` 的 `assistant/message` 用量统计，仅计入 provider 为 DeepSeek 的调用；按 DeepSeek 官方价目表的空闲/高峰两档计费，高峰按北京时间工作日 9:00–12:00、14:00–18:00 判断，并内置 2026 年法定节假日。文件解析结果按路径、修改时间与大小缓存，文件未变时不重复解压解析。
- 新增 `spend.js` 及覆盖自然日/周/月边界、分时价格、节假日、provider 过滤、未知模型、失败跳过与缓存复用的自动化测试。
- **阈值进度条**：DeepSeek 今日 / 本周 / 本月预估消费可分别设置自设金额阈值，Qwen 提供日 / 周 / 月使用节奏条（日参考默认 15%、周参考默认 35%，均可调整；月条为官方月额度已用）。阈值条宽度固定按 0–100% 封顶，超出 100% 时不再加长，百分比数字仍显示实际值。DeepSeek 阈值仅静默展示、不发通知；Qwen 日/周为按本月累计已用比例推算的节奏参考，不是官方日/周额度，也不按日/周清零。
- 显示设置新增各周期的显示开关（DeepSeek 今日/本周/本月、Qwen 日参考/周参考/月）及上述阈值选项，保存到 `settings.json`。

### Changed

- DeepSeek 数据抓取中余额、价格与预估消费三项相互独立：余额或定价暂不可用时仍尽可能展示其他部分；预估消费读取失败不会显示为 ¥0.00。
- 文档同步更新 README、使用说明、故障排查、发布说明与开发经验。界面与文档均明确标注预估消费**为估算值，不等同于官方账单**。

## [0.4.4] - 2026-12-30

### Changed

- Progress bar green-to-yellow blend widened from 50–60% to **40–60%** and yellow-to-red blend widened from 80–85% to **75–85%** (pure green <=40%, pure yellow 60–75%, pure red >=85%, same `#16a34a` / `#eab308` / `#dc2626` anchors) so color transitions start earlier and feel gentler.

## [0.4.3] - 2026-12-30

### Changed

- Sidebar card header, collapsed rail button, and detail panel header now show the official brand vector logos (DeepSeek whale, Qwen mark, Volcano Engine peaks from LobeHub Icons, MIT) inline instead of letter badges; source SVGs archived under `assets/brand/`.
- Card accents and soft tints unified to cool-blue hues derived from the three brand icon colors (blue-violet for DeepSeek, Volcano blue, Qwen blue) for a quieter card shell.
- Progress bars (sidebar cards and detail panel) now use a continuous green-yellow-red scale strictly by unrounded used ratio (`used/total`), independent of whether the display shows remaining or used percent: <=50% pure green (`#16a34a`), 50–60% smooth blend from green to vivid yellow (`#eab308`), 60–80% pure yellow, 80–85% smooth blend to red (`#dc2626`), >=85% pure red; unknown data uses neutral `#94a3b8`. Sidebar bars thickened from 3px to 5px and detail bars from 5px to 6px.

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
