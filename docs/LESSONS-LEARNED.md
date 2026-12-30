# 开发与移植经验

本文记录实现这个插件时实际验证过的设计判断、踩过的坑和原因，供以后修改、移植到其他 DSH 版本或开发类似状态入口时参考。具体故障处理见 [TROUBLESHOOTING.md](./TROUBLESHOOTING.md)。

## 1. 先确认“当前会话”，不要显示全局默认账户

用户要的是随当前工作上下文切换的额度。全局默认模型可能与当前会话不同，多主视图/多个保留会话时也不能简单取会话列表第一个。

本插件的做法：

1. 在会话列表状态中找 `retainedBy.mainView` 排名最高的会话；
2. 没有时再回退 `currentSessionId` / `activeSessionId`；
3. 从 `projectionsBySession[sessionId].values.modelSelection`（或兼容的 `val` 包装）读取 `next` / `lastUsed`；
4. 只有选择投影不存在时才回退模型目录默认值。

经验：

- 模型选择是**会话投影**，不是组件 props 里天然可得的一个字符串。
- DSH 状态结构在版本间可能变化，读取要容错，但不能把“读取失败”悄悄当成“用户选择了另一家”。
- 切换 provider 时应关闭旧面板、清除旧 provider 数据，避免把上一家余额短暂显示在新 provider 下。
- `useSyncExternalStore` 的 `getSnapshot` 必须返回稳定引用；如果每次返回一个新对象，会造成无限重渲染。本插件直接选择 store 快照，再用 `useMemo` 派生 provider，而不是在 `getSnapshot` 中新建对象。

## 2. 侧栏入口与底部状态栏是两种产品

早期版本注册过 `shell.bottom`，后来改为 `sidebar.footer.action`。原因不是单纯美观，而是信息密度和归属：

- 底部全宽条适合全局、常驻、跨会话状态；
- 额度入口需要与当前会话 provider 联动，侧栏卡片更接近“工具/账户入口”；
- `sidebar.footer.action` 的 owner 会传入 `{ wide }`，可据此在展开卡片和窄栏图标之间切换；
- 该槽位是列表，使用自己的 id `dsh-plan-usage-state`，不要复用内置 id，否则可能替换掉原有入口；本插件要始终贴近个人资料区、显示优先级最高，因此注册 `order: Number.MAX_SAFE_INTEGER`（并在根节点附 CSS `order` 兜底），而不是普通小数字，避免后来插件把它往上挤。

验证时不能只检查槽位目录里“有这个注册”。还要确认 `active`、实际 React 渲染、宽/窄两种状态，以及点击后面板是否被侧栏 `overflow` 裁切。

本插件的面板用 `createPortal` 挂到 `document.body`，根据入口的 `getBoundingClientRect()` 计算 `left/bottom/maxHeight`，因此不受侧栏滚动容器裁切。定位时保留 12px 边距，并在窗口 resize 时重算。

## 3. 独立 HTML 测试台能验证 UI，但不能代替真实宿主

开发期曾用一个只提供 `window.__ModuleLoader__`、React 和若干假 store 的页面，在 `127.0.0.1:9412` 验证三种 provider、宽/窄侧栏和面板。它很适合快速检查：

- React 是否能挂载；
- 文案、表格、进度条、倒计时；
- 点击外部/Esc；
- 不同宽度下是否溢出；
- 假数据下的错误态。

但它没有真实 DSH 的全部上下文、认证、模块加载和 CSS 变量，所以最后仍要在真实 DSH 页面检查。尤其是：

- `ctx.sessions.list` 的实际形状；
- `ctx.get('modelDirectories')` 是否可用；
- `require('react-dom')` 和 portal 是否存在；
- 槽位 owner 传入的 props；
- 真实页面 CSP、base path、认证和主题样式。

测试台只是测试工具，不属于插件运行依赖，也不应被打进安装包。

## 4. Host 用原生 HTTP 路由，客户端只访问同源本地 API

当前实现使用：

```js
ctx.inject(['webServer'], (webCtx) => {
  webCtx.effect(() => webCtx.webServer.register({
    kind: 'prefix',
    path: '/api/dsh-plan-usage-state',
    handler,
  }))
})
```

客户端用 `fetch` 请求相对路径。`resolveApiBase(document.baseURI)` 会处理 DSH 部署在子路径时的情况。

为什么不把 CLI 调用直接放客户端：

- 浏览器不能启动 `arkcli` / `qianwen`；
- CLI 路径、进程环境和超时控制属于宿主侧；
- 可以集中缓存、并发去重、限制请求体并做来源校验；
- 密钥继续留在 CLI/DSH 内，不需要暴露给页面脚本。

迁移到其他 DSH 版本时，不要假设旧版 `harness.handle`、RPC service 或 `webServer.register` 签名仍然存在。先用 `cordis_inspect` 查看当前服务方法，再读对应版本的插件示例。`requestRejection` 在某些版本已移除；若调用必须先判断函数是否存在，否则会把所有请求打成 500。当前插件自己做回环/Origin 检查，不依赖这个已移除的方法。

## 5. 回环检查要覆盖 Host、远端地址和跨站请求

只检查 `Origin` 不够：非浏览器请求可能没有 Origin；只检查 remoteAddress 也不够，DNS rebinding 或异常 Host 头仍可能带来风险。

当前规则是：

- `req.socket.remoteAddress` 必须是回环；
- Host 头必须是本机名；
- Origin 存在时必须与 Host 同源；
- `Sec-Fetch-Site: cross-site` 拒绝；
- 设置写入要求 JSON Content-Type 和 16 KiB 上限。

这不是完整的身份认证替代，而是对 DSH 已有本地认证边界的补充。**不要为了“方便手机查看”直接关掉这些检查。** 远程访问应走 DSH 的远程能力和认证。

## 6. CLI 集成：参数、路径和输出都要按真实版本核实

### 6.1 先手动运行，再写解析器

开发时实际核实过：

```powershell
arkcli usage plan --product agent-plan --format json
qianwen subscription tokenplan status --format json
```

不要凭印象使用 `qianwen usage summary` 或笼统的 `subscription status`。它们可能是不同业务接口。CLI 升级后参数和字段也可能变化，应把“命令 + 脱敏 JSON 样本 + 版本”记录下来。

### 6.2 Windows 的桌面进程 PATH 可能不同

终端里能运行，不代表 DSH 主进程能找到。插件在 Windows 额外检查 `%APPDATA%\npm\<cmd>.cmd`，其他情况才退回 `PATH`。这能解决最常见的 npm 全局安装路径问题，但不能覆盖 pnpm、volta、fnm、自定义目录等所有布局。

### 6.3 `exec` 与 `execFile` 的取舍

当前用 `exec` 执行固定命令字符串，参数全部来自代码，不拼接用户输入，因此没有 shell 注入面。设置项不会进入命令行。

若以后允许用户自定义 CLI 路径或参数，应改为 `execFile`/`spawn` 参数数组，并单独处理空格、引号和 shell 转义。不能把用户输入直接拼进现在的字符串。

其他实际约束：

- `timeout` 45 秒，避免 CLI 卡住导致永久 loading；
- `maxBuffer` 8 MiB，防止异常输出撑爆内存；
- `windowsHide: true`，避免弹出控制台窗口；
- 设置 `NO_COLOR` / `FORCE_COLOR=0`，减少 ANSI 转义；
- 错误信息去除 ANSI，只保留末尾若干行并限制长度；
- `extractJson` 容忍 JSON 前后的提示文本，但不能修复退出码非零或结构变化。

## 7. 额度归一化：明确“已用”和“剩余”的来源

Ark 返回 `used`、`total`、`percent`、`reset_at` 等；千问可能返回 `quota.remaining/total/usedPct`，也可能把周期信息放在别处。不同接口的“percent”含义不一定相同。

建议统一成：

```js
{
  key, label,
  used, total, remaining,
  usedPct, remainingPct,
  resetAt, resetKind
}
```

规则：

1. 优先使用接口明确给出的百分比；
2. 缺失时才由数量计算；
3. 已用 + 剩余通常按 100 互补，但要容忍四舍五入和接口异常；
4. 百分比 clamp 到 0–100，避免负剩余或超额导致进度条越界；
5. 数量字段必须验证为有限数字，不能把字符串 `"--"` 当 0；
6. 没有总量时不要编造绝对量；
7. 未知周期保留原始 key，不强行映射成 5h/7d/月。

“剩余/已用”设置只改变**展示口径、进度条长度和文字**，不应重新请求不同接口，也不应改变底层归一化数据；进度条颜色只按未四舍五入的已用比例 `used / total` 计算，与展示口径解绑。这样切换设置可以立即生效，减少 CLI 调用，也不会出现“切到剩余模式后高用量红条变绿”的误判。

进度条做连续绿黄红渐变时，黄色锚点要选高亮度鲜黄（如 `#eab308`）而不是暗琥珀（如 `#d97706`），否则绿色与暗黄在 RGB 线性插值中段会混出发闷的橄榄色。

## 8. 时间显示：倒计时、绝对时间和语义要分开

- 5 小时窗口通常显示“X小时Y分”；天/月窗口显示“X天Y小时”。
- 倒计时每 15 秒本地重算，避免为了秒级显示每分钟启动 CLI。
- `resetAt` 统一解析成时间戳；无法解析时显示原始值或“未返回”，不要得到 `Invalid Date`。
- “重置时间”和“到期时间”不是一回事。千问 `autoRenew=false` 时尤其不能把周期结束时间写成下一次重置。
- 系统休眠后本地倒计时可能落后于实际时间；下一次刷新会校正。若时间已经过去，应显示“即将/已到刷新时间”或类似状态，而不是负数。

## 9. 缓存、失败与旧数据：不能把错误显示成 0

Host 有三层状态：

- `snapshotCache`：短时间缓存成功或失败结果；
- `lastGood`：每个 provider 最近一次成功数据；
- `inflight`：合并相同 provider 的并发请求。

失败时：

- 有旧数据就返回旧数据 + `ok:false` + `stale:true` + 错误；
- 没有旧数据但存在 partial data（如 DeepSeek 价格成功、余额失败）时保留 partial；
- 都没有才返回 `data:null`；
- 前端不把缺失值格式化为 0%。

DeepSeek 还要把余额和价格视为两个独立子任务。余额失败时价格仍返回；刷新价格失败时，旧钱包仍可保留。

缓存时间的经验值：

- 快照基础 TTL 60 秒；
- 强制刷新最小间隔 3 秒；
- CLI 超时 45 秒；
- 定价缓存 24 小时；
- 定价失败退避 5 分钟；
- 前端按用户设置 30/60/300/600 秒轮询，请求自身 70 秒超时。

这些值不是官方限制，只是为了兼顾实时性、CLI 成本和故障恢复。不要把“1 分钟刷新”误解为所有数据每分钟都从远端重新计算：Host 仍可能命中缓存。

## 10. 设置持久化：优先简单、可验证的方案

### 为什么没有使用 DSH Config schema

DSH 插件可以用静态 `Config` schema 和 `configEditor` 管理配置，但本插件最终使用独立 JSON 文件，原因是：

- 设置需要从侧栏面板直接修改，而不是只出现在通用插件配置页；
- 当前 link/本地 bundle 的配置条目状态和 schema 依赖解析需要额外核实；
- 不希望为了一个显示开关引入宿主私有 schema 包或触发插件重启；
- 独立文件便于备份、测试和移植。

如果未来把设置接入 DSH 通用设置页，应重新评估 `z`/schemastery 依赖来源、`.volatile()` 的语义和 `configEditor.edit/editRow` 的版本差异，不要同时维护两套互相覆盖的写入路径。

### 写入必须防止“快速点击互相覆盖”

前端乐观更新，Host 端则：

1. 校验 PATCH 是普通对象且只含已知键；
2. 在串行 Promise 链中读取最新内存设置；
3. 合并本次 patch；
4. 归一化并写临时文件；
5. rename 原子替换；
6. 成功后才更新内存并返回完整设置。

如果每次都基于请求到达时的旧对象整体覆盖，连续切换两个选项可能丢失其中一个。串行链和“链内合并”解决的就是这个问题。

前端只发送发生变化的键；保存期间禁用设置控件，失败则恢复 `settingsRef` 中的上一份完整值。服务端返回归一化后的完整设置，作为最终事实来源。

## 11. 定价页解析要针对表格结构，而不是整篇文本正则

DeepSeek 定价是多列表格，分类单元格有 `rowspan`。直接把 HTML 转文本后按“输入/输出”全局匹配，很容易把不同模型、不同时段的价格错位。

当前解析思路：

1. 找包含模型名的表头；
2. 读取“模型版本”行；
3. 从“价格”行后开始；
4. 对每一行取末尾与模型数相同的单元格；
5. 分类由当前行及继承的缓存/输出类别确定；
6. 时段由“空闲/高峰”确定；
7. 每个模型必须齐 cacheHit/cacheMiss/output × offPeak/peak，否则明确报错。

这是一种**针对当前页面结构的脆弱解析器**，不是通用 HTML 表格引擎。价格页改版时应更新测试样本，而不是简单放宽正则后接受错位数据。

## 12. 测试设计：先覆盖不依赖外部账号的部分

`test/smoke.mjs` 使用伪 Host、伪 `deepseekAccount` 和本地 HTTP 请求验证：

- 路由与方法；
- 回环地址、Host、Origin、Sec-Fetch-Site；
- DeepSeek 钱包多币种合并；
- 定价 HTML 解析；
- 缓存与并发；
- 无账号服务降级；
- 设置默认值、PATCH、持久化、非法值、请求体格式、非回环写入和新实例重读；
- 真实 Ark/Qwen CLI 的只读快照解析。

经验：

- 动态 `import()` 带查询参数，避免同一进程内模块缓存影响“新实例读取设置”测试；
- 每个测试使用临时 `DSH_PLAN_USAGE_STATE_SETTINGS`，不要读写用户真实配置；
- 测试结束删除临时目录；
- 真实 CLI 测试只能只读，不能触发登录、购买、续费或修改 profile；
- 没有订阅或 CLI 的环境应明确跳过/报告，而不是让单元测试只能在作者电脑上通过。若要公开发布，建议把真实 CLI 部分改为可选集成测试，并加入脱敏 JSON fixture。

`node --check` 对包在 `window.__ModuleLoader__.load({ factory })` 里的客户端代码只能检查语法，不能验证 React 运行时。UI 仍需浏览器验证。

## 13. 文档应与实现同步，避免“旧结论”误导

本次文档修订前，README 仍写“固定 60 秒、不提供设置界面”，与新版冲突。类似容易过期的信息还有：

- 入口位置与槽位名；
- 支持的 CLI 子命令；
- 路由路径和认证方式；
- 刷新/缓存秒数；
- DeepSeek 定价模型和示例价格；
- DSH 版本与已验证平台。

建议每次改行为时同步更新：

1. `README.md` 的功能摘要；
2. `docs/USAGE.md` 的前提和操作；
3. `docs/TROUBLESHOOTING.md` 的错误语义；
4. 本文的架构决策与已知限制；
5. `package.json` 版本和 files 白名单。

示例金额、剩余百分比、档位和重置时间只用于说明格式，不应写成长期事实，也不应把作者账户信息作为默认配置。

## 14. 发布前检查清单

- [ ] `node --check index.js client.js settings.js`
- [ ] `node test/smoke.mjs`
- [ ] 在真实 DSH 中确认 Host 无启动错误、Client 注册为 active
- [ ] 分别切换 DeepSeek / Ark / 千问会话，确认不串数据
- [ ] 宽侧栏、窄侧栏、窄窗口和滚动页面下均无裁切/遮挡
- [ ] 打开面板测试 Esc、外部点击、刷新和链接
- [ ] 切换剩余/已用、倒计时、绝对量、刷新间隔，确认立即生效
- [ ] 连续快速修改设置，确认最终文件完整且没有丢更新
- [ ] 重启 DSH，确认设置仍在
- [ ] 模拟 CLI 未登录/超时和旧数据失败，确认不显示假 0
- [ ] 检查浏览器控制台和 Host 日志无异常
- [ ] 确认安装包不含临时测试脚本、真实账号 JSON、日志或密钥
- [ ] 更新 README、使用文档、排障文档和版本号

## 15. 最值得保留的几条教训

1. **先核实真实 CLI 和真实 DSH 服务，再写代码。** 猜测参数、状态结构或路由签名会在后期付出数倍调试成本。
2. **“安装成功”不是“界面可用”。** Host、Client、槽位、React 和实际数据要逐层验证。
3. **错误与零值必须分开。** 额度为 0 是有效业务数据，查询失败不是。
4. **设置也是数据一致性问题。** 乐观更新、串行写入、失败回滚和重启持久化缺一不可。
5. **外部网页解析要承认脆弱性。** 保留错误提示、旧数据和官方链接，不要让价格页拖垮余额/套餐功能。
6. **安全边界不能为本地便利让步。** 不读取密钥、不暴露接口、不执行用户拼入的 shell 命令。
