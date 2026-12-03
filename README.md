# Jiguang Skill

极光统一 AI 助手 Skill：按你的目标选择 JPush SDK 集成、工程与日志诊断、应用资产、消息统计、官方资料和单设备验证推送工作流。

[文档中心](https://jiguang-ai.github.io/) · [极光开发者文档](https://docs.jiguang.cn/jpush) · [极光官方开源入口](https://github.com/jpush) · [Jiguang CLI Skill](https://github.com/jiguang-ai/jiguang-cli)

## 安装与开始

需要 Node.js **20.19.0+** 与 npm，支持 macOS、Windows、Linux。使用官方 CLI 受管安装：

```sh
npm install --global @jiguang_organization/cli @jiguang_organization/product-jpush --registry=https://registry.npmjs.org/
jiguang-cli product list --json
jiguang-cli skills list --json
jiguang-cli doctor --json
```

核对 JPush 为 `installed: true`，确认 Skill 与 Agent 入口后重新加载 Agent。需要时按当前帮助补齐 `jiguang-cli skills install jiguang-skill --json`。仅复制 `SKILL.md` 不包含全部依赖；本仓库的配套参考与脚本必须完整保留。

也可让 Agent 阅读本仓库完整 Skill，按随包[初始化与运行](reference/runtime.md)先检查运行时；返回 `needs-install` 时核对计划并按授权补装，只有 `ready` 才说明就绪。不要手改随包元数据或版本清单。

## 使用示例

- “检查这个 Android 工程的极光推送集成，先只检查，给出问题和依据。”
- “查询这个应用最近七天的推送数据，区分缺失值和零。”
- “给这个 RID 准备一条通知，先展示完整摘要，等我确认后提交一次。”

本地诊断与公开资料查询无需登录；账号查询或推送需要浏览器批准授权。工程修改、构建与发送分别按用户授权。静态检查不证明设备运行通过，提交不等于送达；生命周期查询可能消耗官网额度，结果不明不自动重复。

[Skill 使用指南](https://jiguang-ai.github.io/guide/skills) · [支持与限制](https://jiguang-ai.github.io/guide/support) · [隐私说明](https://jiguang-ai.github.io/guide/privacy)

## 文件与发布来源

根目录的 `SKILL.md`、`reference/`、`sub-skills/`、`scripts/` 共 **20 个文件**原样来自官方 npm 已发布包 **`@jiguang_organization/cli@0.1.2-beta.2`** 中的 `skills/jiguang-skill/`。根 README 独立维护介绍与导航；Skill 内容、内部相对结构及 `cli-managed` 来源元数据保持原样，不混拼其它独立或商店版本。

当前 `0.1.2-beta.2` 为预发布版本。运行时仍由 [CLI 官方 npm 包](https://www.npmjs.com/package/@jiguang_organization/cli)与 [JPush 产品包](https://www.npmjs.com/package/@jiguang_organization/product-jpush)提供，按同一配套版本安装，不包含内部产品实现源码。工具安装、登录和维护参见 [Jiguang CLI Skill](https://github.com/jiguang-ai/jiguang-cli)。

软件为专有软件，条款以官方安装包内 `LICENSE.md` 为准；第三方组件保留各自许可。公开仓库不表示产品源码采用开源许可。反馈时仅提交版本、错误码和脱敏复现步骤，不提交凭据、真实日志或工程备份。
