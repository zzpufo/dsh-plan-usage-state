# 火山方舟 Agent Plan 和 阿里云百炼（千问） Token Plan 用量提示

`dsh-plan-usage-state` 是 **DeepSeek Harness（DSH）** 的侧栏用量卡片插件。入口位于左侧边栏底部、个人资料区上方，默认排在插件市场和其他侧栏入口之后；展开侧栏时显示品牌色卡片，收起时显示图标。目前上线的其他用量插件，要么只能二选一，要么虽然功能更多（比如可以查询余额）但需要的前置设置太多，配置起来很不方便。
经多方比较，通过CLI的命令行实现检查用量，是实现用量提示需求的最简单实现，也是本插件的实现方式。故本插件的使用前提是本机安装ark cli和qianwen cli。
插件纯以氛围编程（vibe coding）的方式完成。

它只显示**当前打开会话所选模型提供方**的数据，切换会话或模型后自动切换：

- 使用**火山方舟 Agent Plan** 时：显示 Agent Plan 档位，以及 5 小时、7 天、1 个月三个窗口的用量百分比、进度条和距重置倒计时；
- 使用 **Qwen（千问）Token Plan** 时：显示套餐名称/档位，以及接口实际返回的各用量窗口百分比、进度条和距重置（或距到期）倒计时；
- 使用 **DeepSeek** 时：显示账户余额、官方模型价格，以及**预估消费额**（今日 / 本周 / 本月）。余额复用 DSH 内置的 DeepSeek 账号登录态，**不需要另外配置 API Key**；预估消费额是按本机 DSH 会话用量与官方挂牌价估算的参考值，**不是官方账单**。预估消费的“本月”默认按自然月（1 日 00:00 起）；可在设置中将“每月起算日”改为 1–31 的任意一天，按日历月实际天数计算，短月自动取月末。

点击卡片打开明细面板与显示设置；再次点击、按 `Esc` 或点击面板外部关闭。左下角保留快捷设置；“设置 → 插件 → 用量提示”中有统一的完整设置页，明细面板底部的“更多设置（打开插件管理）”可直接跳到插件管理界面。

| 当前会话提供方 | 侧栏卡片摘要 | 点击后的明细 |
| --- | --- | --- |
| 火山方舟 Agent Plan | 个人版/企业版与档位；5 小时 / 7 天 / 1 个月百分比与重置倒计时 | 各窗口已用/剩余百分比、精确用量与总量、重置绝对时间、进度条 |
| Qwen Token Plan | 套餐名称/档位；接口返回窗口的百分比与重置（到期）倒计时 | 各窗口用量、百分比、重置/到期时间、进度条与接口提示 |
| DeepSeek | 账户余额；预估消费额（今日 / 本周 / 本月） | 各币种余额；三周期预估消费与 token 明细；官方定价表（缓存命中输入 / 缓存未命中输入 / 输出 × 空闲 / 高峰） |

卡片和详情头部使用各家官方品牌 Logo（透明底矢量图，侧栏收起按钮也显示对应图标），卡片底色统一为淡蓝系。带用量窗口的进度条采用**绿→黄→红连续变色**：按真实已用比例计算，40% 及以下纯绿，40–60% 从绿过渡到鲜黄，60–75% 纯黄，75–85% 过渡到红，85% 及以上纯红；查不到用量时显示灰蓝色。切换“剩余百分比 / 已用百分比”只会改变进度条的长度和文字，**不会改变进度条颜色**。

> “剩余百分比”是套餐额度比例，不是现金余额，也不是模型上下文剩余长度。不同套餐的绝对量单位不同，不能把 Agent Plan 额度、Token Plan Credits 和人民币直接互相换算。

## 使用前提

请先确认以下条件，再安装和使用本插件：

1. **Node.js 20 或更高版本**。可在终端运行 `node --version` 确认。插件使用 Node 标准模块与本机 CLI；测试脚本也要求 Node.js 20+。其中读取 `.zstd` 压缩会话日志需要 Node 内置 zstd（DSH 当前自带的 Node 24 已支持）；若 Node 不支持 zstd，余额与套餐用量仍可用，预估消费会提示读取失败。
2. **已安装并登录火山方舟 `arkcli`**，且当前登录的账号/profile 已订阅 **Agent Plan**。
   - 安装、登录与切换 profile 按火山方舟官方 `arkcli` 文档操作。
   - 确认命令：
     ```powershell
     arkcli --version
     arkcli usage plan --product agent-plan --format json
     ```
   - 第二条命令应返回包含 `items[].periods[]` 的 JSON。这里查询的是 **Agent Plan**，不是按量付费 Endpoint，也不是 Coding Plan。
   - 官方用量与诊断文档：<https://console.volcengine.com/ark/region:cn-beijing/docs/usage-and-diagnostics>
3. **已安装并登录 `qianwen` CLI**，且当前账号已订阅 **Token Plan**。
   - 安装、登录按千问官方 CLI 文档操作。
   - 确认命令：
     ```powershell
     qianwen --version
     qianwen subscription tokenplan status --format json
     ```
   - 这里查询的是 **Token Plan 订阅状态**，不要用 `qianwen usage summary` 等其他用量口径替代。
   - 官方 CLI 文档：<https://platform.qianwenai.com/docs/api-reference/preparation/cli>
4. **使用 DeepSeek 余额与预估消费时**：DSH 已登录 DeepSeek 账号（例如使用 `deepseek-account` 提供方）。不需要 `sk-...` API Key。DeepSeek 官方价格需要能访问 <https://api-docs.deepseek.com/zh-cn/quick_start/pricing>。预估消费额读取本机 `~/.dsh/sessions` 下的 DSH 会话日志。
5. **运行环境**：DSH Desktop / DSH Web。本机在 Windows 桌面端 `0.4.0-rc.2` 验证；其他平台尚未做完整界面验证。DSH 的运行依赖由 DSH 自身管理，但本插件及开发脚本按 Node.js 20+ 编写。

> 插件**不会**自动登录、安装 CLI、修改 profile 或购买/续费套餐。若手动执行上述命令失败，请先按 CLI 的提示登录或检查订阅，再回来使用插件。

## 安装

### 从 DSH 插件管理安装（推荐）

在 DSH 的插件管理界面搜索并安装 npm 包 `dsh-plan-usage-state`。安装完成后：

1. 刷新 DSH 页面（通常 `Ctrl+R` 或重新打开窗口）；
2. 若 Host 代码或 `package.json` 发生变化，请完全重启 DSH 或重载插件；
3. 在左侧边栏底部确认出现用量卡片。


### 从 GitHub 源码安装

```powershell
git clone https://github.com/zzpufo/dsh-plan-usage-state.git
cd dsh-plan-usage-state
```

然后在 DSH 的插件管理中选择“从本地目录安装/添加插件”，指向该目录；或使用你所装 DSH 版本对应的插件安装命令。安装后同样刷新页面或重启 DSH。

### 手动验证安装包内容

```powershell
npm pack --dry-run
```

发布包应只包含运行代码、图标、`locale/`、`cordis.patch.yml`、文档和许可证，不包含 `.dsh` 设置文件、测试临时文件或本机数据。

### 卸载与清理

在 DSH 插件管理中卸载或移除插件即可。卸载不会自动删除显示设置：

```text
Windows: C:\Users\<你的用户名>\.dsh\dsh-plan-usage-state\settings.json
macOS/Linux: ~/.dsh/dsh-plan-usage-state/settings.json
```

如不需要保留设置，可手动删除该文件。**注意：设置文件路径从新版开始使用 `dsh-plan-usage-state`；旧版 `~/.dsh/dsh-provider-usage-bar/settings.json` 不会自动迁移，可手动删除。**

## 使用指南

### 1. 看哪里

打开任意会话，模型提供方为火山方舟、千问或 DeepSeek 时，左侧边栏底部、个人资料区上方会出现用量入口。侧栏展开时是卡片，收起时是品牌图标。入口 `order` 为 `Number.MAX_SAFE_INTEGER`，并有 CSS 兜底，默认始终紧邻个人资料区上方。

### 2. 如何切换提供方

插件读取**当前主视图会话**的模型选择，不看全局默认模型，也不会把三家数据同时写在卡片上。切换当前会话的模型或提供方后，卡片自动切换到对应数据源；不支持的提供方会隐藏入口。

识别规则（不区分大小写）：

- `qianwen`、`qwen`、`千问` → 千问 Token Plan；
- `deepseek`、`深度求索` → DeepSeek；
- `volc`、`ark`、`doubao`、`agent-plan`、`agentplan`、`bytedance`、`方舟` → 火山方舟 Agent Plan；
- 其他提供方 → 隐藏入口。

特殊自定义 provider id 如果不含上述关键字，需要在源码 `client.js` 的 `classifyProvider` 与 `index.js` 的 `PROVIDER_ALIASES` 中补充映射。

### 3. 查看明细与修改显示设置

点击卡片（窄栏点击图标）打开明细面板，底部可以即时调整：

| 设置 | 可选值 | 作用 |
| --- | --- | --- |
| 百分比口径 | 剩余百分比 / 已用百分比 | 影响侧栏文字、明细百分比和进度条长度（不改变进度条颜色） |
| 自动刷新 | 30 秒 / 1 分钟 / 5 分钟 / 10 分钟 | 默认 1 分钟 |
| 显示重置/到期倒计时 | 开 / 关 | 控制倒计时和重置绝对时间 |
| 显示剩余/已用绝对量 | 开 / 关 | 控制明细中的数量与总量 |
| DeepSeek 预估消费显示周期 | 今日 / 本周 / 本月 各开关 | 控制侧栏与详情显示哪些预估消费周期 |
| DeepSeek 每月起算日 | 1–31 的整数，默认 1（自然月） | 决定 DeepSeek 预估消费“本月”从每月哪一天 00:00（北京时间）起算；例如设为 26 时，月周期从每月 26 日到下月 25 日。按日历月实际天数取月末（设为 31 时，2 月从 28/29 日起算），不使用固定 31 天窗口。仅影响 DeepSeek 预估消费的“本月”，日、周及千问、火山官方月周期不变 |
| DeepSeek 推荐限额 | 只填“月推荐限额”（正数，留空则只显示金额、不显示推荐限额条）；再填“日推荐限额占月限额（%）”“周推荐限额占月限额（%）”，默认 20% / 50% | 日/周推荐限额 = 月推荐限额 × 日/周比例；进度 = 预估消费 ÷ 推荐限额；进度条宽度封顶 100%，超出时数字仍显示实际百分比；仅静默提醒，不拦截调用 |
| Qwen 推荐限额显示周期 | 日推荐限额 / 周推荐限额 / 月推荐限额 各开关 | 控制千问卡片与详情显示哪些推荐限额条 |
| Qwen 推荐限额比例 | 日推荐限额默认占月额度 15%、周推荐限额默认占月额度 35%，均可填 0–100 的正数 | 日/周条 = 本月已用比例 ÷ 推荐限额比例；不是官方日/周额度，也不按日/周清零；月条显示官方月额度已用，不设额外推荐限额 |

设置立即生效，并保存到本机 `~/.dsh/dsh-plan-usage-state/settings.json`。该文件只保存显示偏好，不含任何密钥或账号信息。

### 4. 倒计时与刷新规则

- 火山 Agent Plan 的三个窗口分别显示距重置倒计时：5 小时窗口显示“X小时Y分”；7 天和 1 个月窗口显示“X天Y小时”（不足 1 天时直接显示小时）。
- 千问 Token Plan 显示距重置或到期倒计时（`X天Y小时`）。若接口返回 `autoRenew=false`，周期结束时间表示到期时间，界面会写“距到期”，不会误称“距重置”。
- 默认每 60 秒向本地 Host 刷新一次；倒计时每 15 秒在本地重算，不额外请求网络。
- 切换提供方会立即查询对应数据；Host 对快照有短时缓存和并发合并，防止同一时刻反复启动 CLI。
- 查询失败但有旧数据时，保留上次成功结果并标记“刷新失败”；从未成功时显示具体错误，**不会把失败显示成 0%**。

### 5. 数据来源与隐私

| 数据 | 来源 | 说明 |
| --- | --- | --- |
| DeepSeek 余额 | DSH 内置 `deepseekAccount.getBalance()` | 复用 DSH 登录态，不读取/保存密钥 |
| DeepSeek 官方价格 | <https://api-docs.deepseek.com/zh-cn/quick_start/pricing> | Host 缓存 24 小时，失败后退避并保留旧价格 |
| DeepSeek 预估消费（今日 / 本周 / 本月） | 本机 `~/.dsh/sessions` 中 DeepSeek 提供方的会话 usage × 官方分时价 | **估算值，不是官方账单**；只读取带 usage 的模型回复，其他提供方（即使模型名含 deepseek）不计入 |
| 火山方舟 Agent Plan | 本机 `arkcli usage plan --product agent-plan --format json` | 需已安装、登录并订阅 Agent Plan |
| Qwen Token Plan | 本机 `qianwen subscription tokenplan status --format json` | 需已安装、登录并订阅 Token Plan |

- 插件不读取、保存、上传 CLI 凭据或模型 API Key；不自动登录、不修改 CLI profile。
- 预估消费只在本机读取 DSH 会话日志，不读取或上传会话正文，也不向 DeepSeek 新增任何接口调用。
- 火山与千问只执行只读查询命令；CLI 自身访问其服务商网络。
- 本地接口只接受回环地址、匹配的 Host 和同源 Origin，拒绝跨站请求；设置写入还要求 JSON 内容类型。
- 不要为局域网或公网反向代理该本地接口，否则可能暴露余额、套餐用量与错误信息。
- 插件仅通过 DeepSeek 官方定价页请求外部数据（另外的数据交换由本机 CLI 完成）。

## 文档地图

按职责放在以下位置：

| 文档 | 位置 | 内容 |
| --- | --- | --- |
| 项目总览、前提与快速上手 | [README.md](./README.md) | 本文件：功能、前提、安装、使用指南、文档索引 |
| 完整使用说明 | [docs/USAGE.md](./docs/USAGE.md) | 各提供方前提、显示设置、刷新与过期、安全、FAQ |
| 路线图与候选功能 | [docs/ROADMAP.md](./docs/ROADMAP.md) | 围绕 CLI 订阅用量提示的后续功能候选、暂缓项与未来平台标记 |
| 故障排查 | [docs/TROUBLESHOOTING.md](./docs/TROUBLESHOOTING.md) | 不显示入口、本地服务连接失败、403/415、CLI 找不到、余额/价格异常、设置保存失败 |
| 开发与移植经验 | [docs/LESSONS-LEARNED.md](./docs/LESSONS-LEARNED.md) | DSH 会话语义、侧栏槽位与 portal、Host 路由、CLI 解析、缓存与测试经验 |
| 发布与社区上架 | [docs/PUBLISHING.md](./docs/PUBLISHING.md) | GitHub、npm、awesome-dsh-plugin 目录条目与社区公告步骤 |
| 版本记录 | [CHANGELOG.md](./CHANGELOG.md) | 版本变更 |
| 开源许可 | [LICENSE](./LICENSE) | MIT License |

## 目录结构

```text
.
├─ index.js               # Host 模块：CLI 调用、DeepSeek 余额/价格、缓存、本地 HTTP 接口
├─ spend.js               # DeepSeek 预估消费：扫描本机会话日志，按官方分时价估算今日/本周/本月
├─ settings.js            # 设置默认值、归一化与严格校验（Host 与测试共用）
├─ client.js              # Client 模块：侧栏卡片、明细面板、快捷设置与插件设置页
├─ cordis.patch.yml       # DSH bundle 声明
├─ locale/                # 插件市场显示名与描述（zh / en）
├─ icon.svg               # 插件图标
├─ docs/                  # 使用、排障、开发、发布文档
├─ test/smoke.mjs         # 本地冒烟测试
├─ README.md
├─ CHANGELOG.md
└─ LICENSE                # MIT
```

## 开发与自检

要求 Node.js 20 或更高版本：

```powershell
node --check index.js
node --check spend.js
node --check client.js
node --check settings.js
node test/smoke.mjs
```

`test/smoke.mjs` 使用临时设置文件，不读写真实用户设置；真实 CLI 部分只执行只读查询命令，不触发登录、购买、续费或 profile 修改。无 Ark / Qwen 登录环境的机器上，真实 CLI 检查可能失败；此时至少应运行语法检查和针对 DeepSeek 余额/价格解析的离线检查。

### 本地接口（调试用）

```text
GET  /api/dsh-plan-usage-state/snapshot?provider=deepseek|ark|qwen[&force=1]
GET  /api/dsh-plan-usage-state/settings
PATCH /api/dsh-plan-usage-state/settings
```

接口只接受本机回环访问并校验 Host/Origin。

## 常见问题

**侧栏完全没有入口？** 确认当前会话的模型选择属于支持的提供方；新建会话刚切换模型时稍等几秒。更多见 [故障排查](./docs/TROUBLESHOOTING.md)。

**终端能运行 CLI，插件提示找不到命令？** DSH 桌面进程继承的 `PATH` 可能与终端不同。Windows 下插件会额外尝试 `%APPDATA%\npm\arkcli.cmd` 与 `%APPDATA%\npm\qianwen.cmd`；否则把 CLI 所在目录加入用户 `PATH` 后完全重启 DSH。

**CLI 返回未登录/令牌过期？** 先在终端运行前述确认命令，按官方 CLI 提示重新登录；插件不会代为登录。

**设置保存在哪里？** `~/.dsh/dsh-plan-usage-state/settings.json`（Windows 为 `C:\Users\<你>\.dsh\dsh-plan-usage-state\settings.json`）。

**更新后界面没变化？** 客户端改动刷新 DSH 页面；Host、路由或 `package.json` 改动需要重启 DSH 或重载插件。

**DeepSeek 的“预估消费”为什么与官方账单不一致？** 预估只统计本机 DSH 会话日志里 DeepSeek 提供方的模型回复 usage，并按官方挂牌价与北京时间高峰/低峰时段计算；不含同一账号在其他客户端产生的消费、已删除的会话、优惠券、赠送额度抵扣或官方四舍五入/计费规则差异，所以只能作为预估参考，不能代替官方账单。界面上的“预估消费（非官方账单）”就是提示这一点。

完整说明见 [docs/USAGE.md](./docs/USAGE.md)。

## 许可

[MIT](./LICENSE) © 2026 zzpufo
