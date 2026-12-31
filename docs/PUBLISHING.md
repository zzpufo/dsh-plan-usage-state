# 发布与社区上架

本文件只给维护者使用；普通使用请回到 [README](../README.md) 和 [USAGE](./USAGE.md)。

## 1. 发布信息

| 项目 | 值 |
| --- | --- |
| npm 包名 | `dsh-plan-usage-state`（已发布，维护者账号 `zzpufo`） |
| 版本 | `0.6.1` |
| GitHub 仓库 | <https://github.com/zzpufo/dsh-plan-usage-state>（已创建公开仓库，首个发布 tag `v0.4.2`） |
| 中文展示名 | 火山方舟 Agent Plan 和 Qwen Token Plan 用量提示 |
| 许可证 | MIT |
| DSH 插件发现标签 | GitHub topics 至少包含 `dsh-plugin`、`deepseek-harness`、`dsh` |

## 2. 发布前检查

```powershell
node --check index.js
node --check client.js
node --check settings.js
node --check spend.js
node test/smoke.mjs
npm pack --dry-run
```

检查 tarball 只包含：

- `index.js`、`settings.js`、`spend.js`、`client.js`、`cordis.patch.yml`、`icon.svg`；
- `assets/brand/*.svg`（Logo 原文件归档，运行时用 `client.js` 内联 SVG，不依赖外部文件）；
- `locale/*.json`；
- `README.md`、`CHANGELOG.md`、`LICENSE`、`docs/*.md`。

不得包含 `.dsh/`、`settings.json`、测试临时文件、本机路径或凭据。`test/smoke.mjs` 中真实 CLI 检查会访问本机 `arkcli` / `qianwen` 登录态；在没有登录环境的机器上，发布前至少确认语法检查、DeepSeek 余额/价格与设置逻辑的离线用例通过，并在发布说明中写明验证范围。

## 3. GitHub 发布

1. 确认改动已提交并推送到 GitHub 的 `zzpufo/dsh-plan-usage-state`（不要在仓库内附本地设置或日志）：

   ```powershell
   git add .
   git commit -m "release: v0.6.1 ..."
   git push origin main
   ```

2. 确认仓库首页 About 描述与 topics（`dsh-plugin`、`deepseek-harness`、`dsh`、`ark`、`qianwen`）保持正确。
3. 创建发布标签与 Release：

   ```powershell
   git tag -a v0.6.1 -m "v0.6.1"
   git push origin v0.6.1
   ```

   在 GitHub Release 中写清版本说明（可直接用 `CHANGELOG.md` 对应版本段），说明 Node.js 20+、`arkcli` 与 `qianwen` CLI 前提，以及 DeepSeek 预估消费是本地估算、非官方账单。直连 `github.com:443` 偶发不通时，可用 `gh release create` / `gh api` 完成远端标签与 Release 操作。

## 4. npm 发布

发布前先用 `npm whoami` 确认当前已登录为 `zzpufo`。若登录失效，请由维护者在交互终端自行运行 `npm login`，不要把密码、邮箱或 2FA 验证码发给助手：

```powershell
npm whoami
npm publish --access public
```

发布后检查：

```powershell
npm view dsh-plan-usage-state version
npm view dsh-plan-usage-state dist.tarball
```

应显示当前发布的版本号（如 `0.6.1`）。如需修正已发布版本，优先递增发布新版本号，不要 unpublish 或覆盖已发布版本。

## 5. 上架 awesome-dsh-plugin（DSH 社区插件市场）

DSH 社区插件目录由 [`awesome-dsh-plugin/awesome-dsh-plugin`](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 维护；`dshmarket`、`dsh-m` 等读取它的数据。上架方式是向该仓库提 PR，而不是在这里修改 `dsh-m`。

1. Fork `awesome-dsh-plugin/awesome-dsh-plugin`，按仓库贡献指南操作。
2. 新增单文件 `data/plugins/zzpufo__dsh-plan-usage-state.yml`，不要直接手改 README 列表。可直接复制本仓库已准备好的 [awesome-dsh-plugin-entry.yml](./awesome-dsh-plugin-entry.yml)（与下面内容一致）：

   ```yaml
   url: https://github.com/zzpufo/dsh-plan-usage-state
   name: zzpufo/dsh-plan-usage-state
   category: usage
   description:
     en: DSH sidebar usage card that follows the current session's model provider and shows DeepSeek balance, pricing and local estimated today/week/month spend, Volcengine Ark Agent Plan windows, or Qianwen Token Plan usage with reset countdowns.
     zh: DSH 侧栏用量卡片，跟随当前会话的模型提供方显示 DeepSeek 余额、价格与今日/本周/本月本地预估消费，火山方舟 Agent Plan 各窗口或千问 Token Plan 用量及重置倒计时。
   ```

   说明：`category` 必须取目录允许值之一（本条目为 `usage`）；文件名必须由 `url` 推导为 `zzpufo__dsh-plan-usage-state.yml`；`description.en` 必填、单行、以句号结尾。`icon` 为可选项，只接受 GitHub 托管的位图（png/jpg/jpeg/webp），本仓库目前只有 `icon.svg`，所以先不填，让市场自动回退到 GitHub 头像。`url` 填 `https://github.com/zzpufo/dsh-plan-usage-state`。
3. 仓库需公开、包含真实代码并带 `dsh-plugin` topic；按 [官方发布指南](https://awesome-dsh-plugin.com/guides/how-to-publish-dsh-plugin/) 确认仓库公开时长等要求（指南曾要求仓库至少公开 1 天，实际以提交时的校验规则为准）。
4. 提交 PR（一个 PR 只新增这一个 YAML 文件），等待自动校验与合并。合并后目录会生成列表、站点与索引。

## 6. 社区公告与其他发现渠道

- 在 [`deepseek-ai/deepseek-harness` 的 Discussions](https://github.com/deepseek-ai/deepseek-harness/discussions) 中，在 `Show Your Plugins!` 分类发帖，附上仓库、npm 包名、一张侧栏截图和前置条件。
- 可提交到 [DSH Hub](https://dsh-hub.cc) 等按 `dsh-plugin` topic 自动发现的索引；也可以主动提交项目信息。
- GitHub 仓库保持 `dsh-plugin` topic，README 首屏写明 Node.js 20+、`arkcli`、`qianwen` 前提与 npm 安装名。

## 7. 发布后验证

- 在一个**全新** DSH profile 按 README 步骤安装 `dsh-plan-usage-state`；
- 确认旧包 `dsh-provider-usage-bar` 不再出现；
- 分别用 DeepSeek、火山方舟 Agent Plan、Qwen Token Plan 三种 provider 打开会话，检查侧栏入口、明细面板、倒计时和设置保存；在 DeepSeek 会话确认余额下方与详情面板的“预估消费（非官方账单）”已展示且三个周期金额有数据；
- 确认不支持的 provider 隐藏入口，且不泄露任何 CLI 凭据或本机设置。
