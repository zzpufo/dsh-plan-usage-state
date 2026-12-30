# 使用说明与前提

## 1. 这是什么

`dsh-plan-usage-state` 是 DeepSeek Harness（DSH）的侧栏额度提示插件，中文名为“火山方舟 Agent Plan 和 Qwen Token Plan 用量提示”。它跟随**当前打开会话所选的模型提供方**，只显示对应一家的数据，不把不同套餐的余额、额度或价格混在一起。

入口位于左侧栏底部、紧邻个人资料区上方，并默认固定在其他侧栏入口之后、不被新增插件往上挤。侧栏展开时以带品牌色的卡片显示提供方、套餐、百分比进度条和倒计时；收起时只显示提供方图标。点击图标或卡片打开详情，再次点击、按 Esc 或点击面板外部关闭。

支持：

- **DeepSeek**：账户余额；官方模型价格。
- **火山方舟 Agent Plan**：个人版/企业版与档位；5 小时、7 天、1 个月窗口的百分比、绝对用量和重置时间。
- **千问 Token Plan**：套餐名称/版本；月度、每周、5 小时等接口实际返回的窗口，以及重置或到期时间。

> 这里的“剩余百分比”是按套餐额度计算的剩余比例，不是账户现金余额，也不是模型上下文窗口剩余比例。不同套餐的绝对量单位不同，不能把 Ark 的额度单位和千问的 Credits 或人民币直接比较。

## 2. 运行环境

- DSH Web/桌面端（本机在 Windows 桌面端 `0.4.0-rc.2` 验证）。
- Node.js **20 或更新版本**（插件使用 `node:` 内置模块、`fetch`、`AbortSignal.timeout`）。
- 当前主要在 Windows 上验证；macOS/Linux 可通过 `PATH` 中的 CLI 使用，尚未做完整桌面界面验证。
- 能访问 DSH 本地页面。DeepSeek 官方价格还需要访问 `api-docs.deepseek.com`；其余数据来自本机 CLI 或 DSH 内置账号服务。

## 3. 各提供方的前提

### DeepSeek

1. 在 DSH 中使用 `deepseek-account` 并已登录。
2. 当前会话选择 DeepSeek 模型，例如 `deepseek-flash`。
3. 不需要为这个插件单独填写 `sk-...` API Key。

余额来自 DSH 内置 `deepseekAccount.getBalance()`，复用 DSH 的账号登录态。未登录时余额区域会提示不可用，但官方价格仍可单独获取。插件不会读取或保存 DeepSeek 密钥。

### 火山方舟 Agent Plan

1. 已安装官方 `arkcli`，并能在终端执行：

   ```powershell
   arkcli --version
   ```

2. 已完成登录，且当前 profile 对应账号已订阅 Agent Plan。
3. 手动确认数据命令：

   ```powershell
   arkcli usage plan --product agent-plan --format json
   ```

   应返回包含 `items[].periods[]` 的 JSON。若命令要求重新登录、选择 profile 或提示未订阅，请先按 arkcli 的提示处理；插件不会代替你登录。

4. 插件需要的是 **Agent Plan**，不是普通按量付费的方舟 Endpoint，也不是 Coding Plan。普通推理 API 的费用不会因此变成套餐额度。

### 千问 Token Plan

1. 已安装官方 `qianwen` CLI，并完成登录。
2. 当前账号已订阅 Token Plan。
3. 手动确认数据命令：

   ```powershell
   qianwen subscription tokenplan status --format json
   ```

   该命令查询的是 **Token Plan 订阅状态**。`qianwen usage summary` 等命令属于另一类用量口径，不能替代它；`subscription status` 也不一定等于 `subscription tokenplan status`，请以本机 CLI 的实际帮助和返回为准。

4. 未开启自动续费时，接口中的周期结束时间可能是**到期时间**，插件会写“距到期”，不会把它误称为下一次重置。

## 4. 显示设置

在任一提供方的详情面板底部可以修改：

| 设置 | 可选值 | 作用 |
| --- | --- | --- |
| 百分比口径 | 剩余百分比 / 已用百分比 | 同时影响侧栏、悬停提示、详情大百分比和进度条 |
| 自动刷新 | 30 秒 / 1 分钟 / 5 分钟 / 10 分钟 | 重新向本地 Host 请求数据；Host 另有短时缓存和防并发控制 |
| 显示重置/到期倒计时 | 开 / 关 | 控制侧栏倒计时、详情中的绝对时间与剩余时间 |
| 显示剩余/已用绝对量 | 开 / 关 | 控制详情中的数值明细；接口只给百分比时仍显示相应提示 |

设置立即生效，并保存到：

```text
~/.dsh/dsh-plan-usage-state/settings.json
```

Windows 通常是：

```text
C:\Users\<你的用户名>\.dsh\dsh-plan-usage-state\settings.json
```

该文件只含界面偏好，不含密钥。写入采用临时文件加原子替换，并串行处理连续保存；快速切换多个选项不会互相覆盖。若保存失败，界面会恢复修改前的值并显示原因。文件损坏时插件回退到默认设置，不影响额度查询；下次成功保存会修复文件。

测试或特殊部署可用环境变量 `DSH_PLAN_USAGE_STATE_SETTINGS` 指定其他设置文件路径。一般使用不需要设置它。

## 5. 刷新与过期数据

- 前端按所选间隔请求当前提供方；切换提供方会立即查询。
- 倒计时每 15 秒在本地重算，不需要等网络刷新。
- Host 缓存快照，相同提供方的并发请求会合并；短时间重复“立即刷新”也有最小间隔，避免频繁启动 CLI。
- 查询失败但有旧数据时，继续显示上次成功数据，并显示琥珀色警告点和“刷新失败”提示。
- 从未成功获取数据时显示“查询失败”，点击入口查看具体错误。**失败不会显示成 0%**，因为 0% 可能表示额度已经用完。
- DeepSeek 余额失败和价格失败相互独立：价格不可用不影响余额，余额不可用也不影响价格表。

## 6. 提供方识别

插件读取当前主视图会话的模型选择投影，而不是只看全局默认模型。识别时不区分大小写，规则包括：

- 含 `qianwen`、`qwen`、`千问`：千问；
- 含 `deepseek`、`深度求索`：DeepSeek；
- 含 `volc`、`ark`、`doubao`、`agent-plan`、`agentplan`、`bytedance`、`方舟`：火山；
- 其他提供方：隐藏入口。

如果会话尚未产生模型选择投影，会尝试模型目录中的默认模型。手动指定的特殊 provider id 若不含上述关键字，可能无法识别；此时可在代码的 `classifyProvider` 与 Host `PROVIDER_ALIASES` 中补充映射。

## 7. 安全与隐私

- 插件不读取、不保存、不上传 CLI 的登录凭据或模型 API Key。
- 火山和千问数据通过本机 CLI 获取，登录态由各自 CLI 管理。
- DeepSeek 余额通过 DSH 内置账号服务获取。
- 除 DeepSeek 官方定价页外，插件不主动请求外部数据服务。
- 本地接口只接受回环地址、匹配的 Host 和同源 Origin，并拒绝 `Sec-Fetch-Site: cross-site`。设置写入还要求 JSON 请求体。
- 不要为了让局域网或公网访问而把该接口反向代理出去；它会暴露账户余额、套餐用量和错误信息。

## 8. 常见问题

### 终端能运行 CLI，插件却提示找不到命令

DSH 桌面进程的 `PATH` 可能与你正在使用的终端不同。Windows 下插件会额外尝试：

```text
%APPDATA%\npm\arkcli.cmd
%APPDATA%\npm\qianwen.cmd
```

如果 CLI 装在其他位置，请把其目录加入 DSH 进程可继承的用户 `PATH`，然后完全退出并重启 DSH。仅重开一个终端不会改变已运行桌面进程的环境。

### CLI 返回未登录、令牌过期或无权限

先在终端运行第 3 节中的同一条命令，按官方 CLI 的提示重新登录或切换 profile。插件只转述错误摘要，不会自动打开登录流程，也不会修改 CLI 配置。

### 为什么只显示一个千问窗口或没有月度窗口

以当前账号套餐和 CLI 实际返回为准。不同档位、活动版本、企业席位的窗口数量和字段可能不同。插件按返回顺序展示可识别的 `month`、`week`、`5h` 等周期，不伪造缺失窗口。

### 为什么百分比和我在官方页面看到的小数略有差异

接口可能返回 `percent`、`usedPct`、`remainingPct`，也可能只返回 `used/total`。插件优先使用明确的百分比字段；缺失时才由数量计算，并在前端格式化为 1–2 位小数。若官方页面使用另一套取整规则，末位可能不同。

### 为什么价格表没有更新

DeepSeek 定价在 Host 缓存 24 小时。抓取或解析失败时，5 分钟内不重复抓取；有旧价格会标注过期，没有旧价格则保留官方链接。网页结构改版可能导致解析失败，此时余额和套餐功能不受影响。

### 更新代码后界面没有变化

客户端代码需要刷新 DSH 页面（通常 Ctrl+R；桌面端可完全重启）。Host 代码、路由或 `package.json` 的变更通常需要重启 DSH 或通过插件管理界面重载。仅刷新前端不一定会重新执行 Host `apply()`。

更系统的故障定位与开发经验见 [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) 和 [LESSONS-LEARNED.md](./LESSONS-LEARNED.md)。
