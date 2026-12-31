# 故障排查

按“现象 → 先检查什么 → 常见原因与处理”组织。命令示例以 Windows PowerShell 为主，macOS/Linux 把 `.cmd` 相关说明忽略即可。

## 1. 先判断问题在哪一层

数据链路是：

```text
当前会话模型选择
  → client.js 判断提供方、定时请求
  → DSH 本机 Host 的 /api/dsh-plan-usage-state/*
  → DeepSeek 账号服务 / arkcli / qianwen / 官方价格页
```

因此排查顺序建议：

1. 侧栏是否有入口；没有，先查提供方识别和客户端加载。
2. 面板是否提示“无法连接 DSH 本地服务”；这通常是 Host 路由或插件未加载。
3. 面板是否显示具体 CLI/账号错误；这通常是登录、订阅、命令路径或接口字段问题。
4. 只有某一项异常；按 DeepSeek、Ark、千问或价格表分别处理，不要把整个插件判为失效。

## 2. 侧栏完全没有入口

### 当前模型不属于支持的三家

插件只识别 DeepSeek、火山方舟、千问。先确认当前打开的是具体会话，并且该会话选择了这三家之一的模型。

识别依据不只是“模型名叫什么”，而是模型选择里的 `provider`。特殊网关或自定义 provider id 可能不含 `deepseek`、`ark`、`qwen` 等关键字。

处理：在 `client.js` 的 `classifyProvider` 和 `index.js` 的 `PROVIDER_ALIASES` 中增加显式映射，然后分别验证客户端与 Host。

### 当前会话的模型选择投影尚未就绪

客户端读取会话的 `modelSelection` 投影；没有时尝试模型目录默认值。刚新建会话、会话尚未同步或投影结构随 DSH 版本变化时，可能短暂为空。

处理：等待几秒、切换一次模型或会话。若仍不显示，用 DSH 的槽位检查工具确认：

- 槽位：`sidebar.footer.action`
- 注册 id：`dsh-plan-usage-state`
- `active: true`

不要只看 `package.json` 或配置文件存在；“已安装”“Host 已启动”“Client 已注册”“React 实际渲染”是四个不同状态。

### 更新后没有刷新客户端

`client.js` 是浏览器端代码，Host 重启不会自动替换已经运行的页面代码。

处理：刷新 DSH 页面；仍异常时完全退出并重启 DSH。查看浏览器控制台是否有模块加载、React 渲染或 `require` 错误。

## 3. 提示“无法连接 DSH 本地服务，请确认插件宿主已加载”

这表示客户端 `fetch` 没有得到合法 JSON，不等于某家 CLI 没登录。

检查：

1. 插件 Host 是否真的处于运行状态，而不是配置中关闭、启动失败或等待依赖。
2. 当前 DSH 页面地址是否就是该 Host。插件会根据 `document.baseURI` 推导子路径；通过反向代理、特殊 base path 或另一端口打开时，要确认 `/api/dsh-plan-usage-state` 被正确转发。
3. Host 是否注册了两个路由：
   - `GET /api/dsh-plan-usage-state/snapshot`
   - `GET/PATCH /api/dsh-plan-usage-state/settings`
4. 浏览器 Network 中请求的状态码和响应体：401/403 可能是本地认证或来源校验，404 是路由/base path，500 是 Host 内部异常，连接失败是 Host/端口问题。

本插件使用 `webServer.register({ kind: 'exact', path: ... })` 注册两个精确路由，不是旧版动态沙箱的 `harness.handle`。不同 DSH 版本的 RPC/HTTP 暴露方式可能不同，移植时应以当前版本的 `webServer` 服务声明和现有插件实现为准。

## 4. HTTP 403：仅允许本机回环地址或来源被拒绝

Host 同时检查：

- TCP 远端地址必须是 `127.0.0.1`、`::1` 或 `::ffff:127.0.0.1`；
- Host 头必须是 `127.0.0.1`、`localhost` 或 `[::1]`；
- 存在 Origin 时，其 host 必须与请求 Host 一致；
- `Sec-Fetch-Site: cross-site` 直接拒绝。

常见触发：

- 用局域网 IP、机器名或域名访问本来只给本机使用的接口；
- 浏览器页面与 API 的 host/端口不一致，或反向代理改写了 Host/Origin；
- 从另一个网页跨域调用；
- 测试请求显式使用了非回环 `remoteAddress`。

处理：直接从 DSH 本机页面访问，不要把该接口暴露到局域网/公网。若确需远程访问，应使用 DSH 自己的远程访问与认证体系，而不是简单放宽本插件的回环检查。

## 5. HTTP 405 / 413 / 415（设置接口）

- `405`：`snapshot` 只接受 GET；`settings` 只接受 GET 或 PATCH。
- `415`：设置 PATCH 必须带 `Content-Type: application/json`。
- `413`：设置请求体超过 16 KiB。正常只提交一个键，不应触发。
- `400`：JSON 无法解析，或字段/取值不合法。

合法设置只有：

```json
{
  "percentMode": "remaining",
  "showCountdown": true,
  "showAbsolute": true,
  "refreshSeconds": 60,
  "spendShowToday": true,
  "spendShowWeek": true,
  "spendShowMonth": true,
  "spendMonthStartDay": 1,
  "spendLimitMonth": null,
  "spendDayPct": 20,
  "spendWeekPct": 50,
  "qwenShowDay": true,
  "qwenShowWeek": true,
  "qwenShowMonth": true,
  "qwenDayPct": 15,
  "qwenWeekPct": 35
}
```

`percentMode` 只能是 `remaining` 或 `used`；`refreshSeconds` 只能是 `30`、`60`、`300`、`600`。`spendMonthStartDay` 必须是 1–31 的整数（默认 1）。`spendLimitMonth` 必须是正数或 `null`（`null` 表示只显示金额、不显示推荐限额进度条）；`spendDayPct`、`spendWeekPct`、`qwenDayPct`、`qwenWeekPct` 必须是大于 0 且不超过 100 的数字。布尔字段必须是 JSON 布尔值，不能是字符串 `"false"`。未知字段会被拒绝，避免把拼写错误静默保存成另一份配置。旧版 `spendLimitToday` / `spendLimitWeek` 只作为读取迁移来源，不再接受为写入字段；迁移时按旧月限额折算成百分比，旧日/周限额高于月限额时比例封顶 100%。

## 6. DeepSeek 余额不可用

### 提示“DSH 内置 DeepSeek 账号服务不可用”

Host 通过 `ctx.get('deepseekAccount')` 可选获取服务，而不是硬依赖。当前 DSH 版本若没有该服务、服务名改变或宿主尚未提供，就会出现此提示。

处理：

- 确认 DSH 已登录 DeepSeek 账号；
- 用当前版本的运行时服务目录确认 `deepseekAccount` 与 `getBalance` 是否存在；
- 移植时检查 `ctx.inject` 和可选服务约定，不要在 `apply` 顶层直接读取一个可能不存在的 `ctx.deepseekAccount`，否则整个插件可能启动失败。

### 提示“DeepSeek 账号未登录”或“余额查询失败”

先在 DSH 内确认 DeepSeek 账号状态。这里复用的是 DSH 账号登录态，与你在终端使用的 `DEEPSEEK_API_KEY` 不是同一套凭据。

未登录时，官方价格区域仍可使用；余额失败不会阻止价格表返回。

### 多币种如何显示

DSH 可能返回多个币种。插件按币种分别合并充值钱包和赠金钱包，不会把人民币与美元直接相加。`total = recharge + bonus`，界面只显示合并后的总余额，保留两位小数，内部计算最多保留六位。

### 预估消费不可用或与官方账单不一致

预估消费只在 DeepSeek 会话里显示，侧栏余额下方的小字和详情面板里的“预估消费（非官方账单）”区块是同一份数据。它不是 DSH 或 DeepSeek 的官方账单，官方账单与插件预估值不一致是预期情况，差异通常来自：

- 同一 DeepSeek 账号在 DSH 之外（其他客户端、API 调用）的消费不在本插件统计范围内；
- 已删除的会话、损坏或无法解压的会话文件会被跳过（详情面板会提示读取失败的文件数量），不会计入，也不会显示成 ¥0.00；
- 优惠券、赠送额度抵扣、退款，以及官方计费取整规则可能造成差异；
- 法定节假日按内置日历判断（内置 2026 年；其他年份回退到周末与固定法定日），跨年或临时调休可能造成高峰/空闲档位判断不同。

排查顺序：

1. 在详情面板确认三个周期的金额和“预估消费（非官方账单）”标识；侧栏分时计价口径应与官方价目表一致。
2. 看详情面板是否提示“未定价模型”或“读取失败的文件数量”。未定价模型不会按 ¥0 计入；读取失败的会话会被跳过。
3. 确认当前会话 provider 是 DeepSeek（`deepseek-account` 等）；千问 Token Plan 里即使模型名带 `deepseek`，也不计入 DeepSeek 消费。
4. 如果预估消费全部不可用并提示“定价不可用”，先按第 7 节检查 DeepSeek 价格表；预估消费依赖官方价格表才能计算。
5. 如果 `.zstd` 会话日志读取失败，确认 DSH 自带运行时版本支持 Node 内置 zstd（当前自带的 Node 24 满足）；Node 版本不支持时余额与套餐用量仍然正常。

官方账单请以 DeepSeek 开放平台控制台账单为准；本功能只作日常参考，不能用于对账或报销。

## 7. DeepSeek 价格表为空、过期或解析失败

症状：

- “定价暂不可用”；
- “定价刷新失败……以下为上次成功获取的价格”；
- 价格表缺少模型或某一类价格。

先打开官方页面确认其结构是否变化：

<https://api-docs.deepseek.com/zh-cn/quick_start/pricing>

插件解析的是页面 HTML 表格，而不是稳定的 JSON API。以下变化都可能使解析失效：

- 模型列增删或顺序改变；
- “模型版本”行位置改变；
- 缓存命中、缓存未命中、输出等分类单元格使用 `rowspan`，后续行不再重复分类名；
- 空闲/高峰时段的措辞或列结构改变；
- 页面改为客户端动态渲染，HTTP 拿到的 HTML 不再含价格表。

当前解析器按模型列、版本行、分类继承和末尾模型单元格处理。修改后应把一份真实 HTML 样本加入离线测试，避免每次只靠线上页面验证。

价格缓存 24 小时；失败后退避 5 分钟，有旧数据则标记 `stale`。所以更新价格后不会立刻再次抓取，可等待缓存过期或重启 Host。DeepSeek 预估消费使用同一份官方价格表（区分空闲/高峰价）；价格不可用时预估消费也暂不可用，但余额仍可单独展示。

## 8. 火山方舟：找不到命令或执行失败

先运行：

```powershell
arkcli --version
arkcli usage plan --product agent-plan --format json
```

### 终端正常，DSH 内找不到

桌面进程继承的 `PATH` 可能不同于终端。Windows 下插件额外查找 `%APPDATA%\npm\arkcli.cmd` 和 `~\AppData\Roaming\npm\arkcli.cmd`。

若 CLI 由其他包管理器安装，把实际目录加入用户 `PATH`，然后**完全重启 DSH**。不要只重开终端。

### 命令返回未登录、profile 错误或未订阅

按 arkcli 自己的提示登录、切换 profile 或确认 Agent Plan 订阅。插件不会自动登录或切换账号。

注意：

- `--product agent-plan` 不能省略成普通 usage 查询；
- Agent Plan、Coding Plan、普通方舟推理 Endpoint 是不同口径；
- 企业席位可能还要确认当前 profile/seat；
- CLI 标准输出可能混入提示文本，插件因此截取第一个 `{` 到最后一个 `}`；但若提示本身改变了 JSON 结构或输出到标准错误并返回非零退出码，仍会失败。

### 窗口名称对不上

解析器把 `5h`/`5hour` 等归为 `5h`，把 `weekly`/`week`/`7d` 等归为 `7d`，把 `monthly`/`month`/`30d` 归为 `month`。若官方新增窗口或改了 label，界面会显示原始 key；必要时扩展 `arkPeriodKey`，不要把未知窗口硬塞进已有三个窗口。

## 9. 千问：状态不对、显示到期或百分比异常

先运行：

```powershell
qianwen subscription tokenplan status --format json
```

### 用错命令

`qianwen usage summary`、普通 `subscription status` 和 `subscription tokenplan status` 的返回口径可能不同。本插件需要 Token Plan 的订阅与额度结构，不能把任意“usage”输出当成同一回事。

若你的 CLI 版本没有该子命令，先查看：

```powershell
qianwen subscription --help
qianwen subscription tokenplan --help
```

再按实际 JSON 调整 `fetchQwen`，而不是猜字段。

### 为什么显示“距到期”而不是“距重置”

只有接口语义明确表示下一次额度刷新时，才应称为“重置”。`nextCycleFlushTime` 在 `autoRenew=true` 时可用于下一周期刷新；未自动续费时，周期结束更适合显示为“到期”。

如果接口没有可靠的重置字段，就显示“接口未返回重置时间”，不要用订阅开始时间加 30 天自行猜测。

### 为什么剩余是 0

先区分“查询失败”和“查询成功、额度确实为 0”。后者会返回合法的 `remaining=0` 或 `usedPct=100`，界面正常显示 0%；前者保留旧数据或显示错误，不会伪造 0。

不同套餐可能只返回月度、每周、5 小时中的部分窗口。以实际返回为准，不补造窗口，也不把一个窗口的百分比当成全部套餐的总剩余。

## 10. 设置保存后又恢复原值

这是前端在 PATCH 失败时回滚乐观更新，不是设置没有生效。

### 报“未知设置项：spendDayPct / spendWeekPct”等新字段错误

从 0.5.x 升级到 0.6.x 后，如果修改 DeepSeek 日/周推荐限额比例时提示“未知设置项：spendDayPct”或“未知设置项：spendWeekPct”，先确认当前 DSH Host 是否仍在运行旧版插件代码。0.6.x 的 `settings.js` 已接受这些字段，旧版 Host 的校验器不认识它们，会返回 400 并让前端回滚刚才的修改。

处理方式：

1. **完全退出并重启 DSH**（不是只关闭窗口或刷新页面），让 Host 重新加载 `settings.js` / `index.js`；只刷新页面只会更新 `client.js` 浏览器端代码。
2. 重启后重新修改比例并保存；`~/.dsh/dsh-plan-usage-state/settings.json` 应写入 `spendDayPct` / `spendWeekPct`（默认 20 / 50）。
3. 仍报同一错误时，检查是否仍有多个 DSH Host 进程或旧的本地服务占用了同一路由，以及插件目录是否指向旧版本。

注意：用量超过 100% 属于正常情况。推荐限额进度条宽度固定封顶在 100%，百分比数字仍显示真实值（例如 120%）。

### 保存后仍回滚，但报错不是新字段

检查面板中的红色错误文字、Host 日志和 `settings.json`：

```text
~/.dsh/dsh-plan-usage-state/settings.json
```

常见原因：

- 配置目录不可写；
- 安全软件或同步盘阻止临时文件重命名；
- 文件被其他程序占用；
- 请求被 403/415/400 拒绝；
- 多个旧版本 Host 同时响应同一路由。

保存过程是“同目录临时文件 + rename”。如果当前平台不允许覆盖已有文件或目录权限异常，rename 可能失败；此时应修复目录权限，而不是让界面假装保存成功。

文件损坏不会阻止查询：Host 会警告并使用默认值，下一次成功保存会重写完整文件。

## 11. 刷新间隔与预期不同

- 设置保存后，下一次数据请求按新间隔安排；切换间隔会立即触发一次查询。
- Host 对相同提供方有 60 秒缓存，对“强制刷新”还有约 3 秒最小间隔，用来合并并发和避免频繁启动 CLI。因此连续点击刷新不一定每次都重新执行 CLI。
- CLI 本身可能耗时数秒至数十秒；45 秒超时后才报错。
- 倒计时每 15 秒本地更新，不代表每 15 秒重新查询账户。
- 浏览器页面挂起或系统休眠后，定时器可能延迟；恢复后会按浏览器调度继续。

## 12. 如何保留现场信息

提问题或记录缺陷时，建议提供：

1. DSH 版本、操作系统、插件版本；
2. 当前 provider 原始 id（可在模型选择/调试信息中查看）；
3. 面板完整错误文字和截图；
4. 对应 CLI 的版本、退出码和脱敏后的 JSON 字段结构；
5. 浏览器 Network 中该请求的状态码，以及 Host 是否记录异常；
6. `settings.json` 内容（不含密钥，但若有自定义路径请自行脱敏）。
7. DeepSeek 预估消费异常时，补充详情面板显示的未定价模型名、读取失败文件数量，以及 `~/.dsh/sessions` 下是否存在对应 `.jsonl` / `.jsonl.zstd` 文件（只需提供数量，不要上传会话正文）。

不要把登录令牌、Cookie、API Key 或完整账号配置贴进 issue。本插件不需要这些信息。
