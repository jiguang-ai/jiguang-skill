---
name: jiguang-skill
description: 极光统一 AI Agent Skill。用于 JPush SDK 集成、工程与日志诊断、应用资产与 VIP 查询、单设备验证推送、消息详情、推送统计及报表、审核知识检索、公开版本和文档变化监控；按用户目标选择工作流。
license: "Proprietary"
metadata:
  build-target: "release"
  distribution: "cli-managed"
  version: "0.1.4"
  keywords: "极光, Jiguang, JPush, SDK 集成, 推送诊断, 版本监控"
  aliases: "极光 Skill, JPush Skill"
  category: developer-tools
  author: 极光团队
  requires: "Node.js >=20.19.0, npm; 初始化入口按需复用或准备 JPush 运行时"
  install: "jiguang-cli skills install jiguang-skill"
  update-policy: "stable-patch-on-use; user-disable; preserve-install-source"
---

# 极光统一 Skill

按用户目标选择 JPush 工作流，事实和字段以当前 CLI 的结构化结果、审核知识及官方文档为准。

## 前置条件与 CLI 依赖

本 Skill 负责理解目标、选择工作流和解释结果；文档检索、SDK 集成、工程与日志诊断、账号查询及推送由极光 CLI 与 JPush 产品包执行。仅导入 Skill 文件不代表这些功能已可用。完整 Skill 自带 Node.js 初始化脚本，**无需预装 CLI，也不要求另一个 Skill 已安装**；已有兼容运行时优先复用，缺少时按[初始化与运行](reference/runtime.md)中的条件和步骤补装。

- 用户要求“安装并配置”“检查 Skill 是否可用”时，以及首次执行实际功能前，必须调用随包 `scripts/runtime.mjs check`。纯说明咨询无需检测、安装或登录。
- 返回 `needs-install` 时展示包、版本、来源和安装位置，按已有授权或取得确认后安装，再次检查；返回 `blocked` 或错误时说明具体原因，不绕过校验。
- 仅返回 `ready` 才说明运行时就绪；未安装或受阻时明确说明“Skill 文件已安装，运行时尚未就绪”。账号授权与实际任务结果另行验证。

本文中的 `jiguang-cli <参数>` 通过 `node "<Skill目录>/scripts/runtime.mjs" run -- <参数>` 执行。使用 --json，参数以当前叶 schema / --help 为准，不自行调用官网 HTTP 接口。安装方式、使用前检查及更新边界见本包[初始化与运行](reference/runtime.md)，无需另装其它 Skill。

## 场景路由

先按用户目标命中工作流，再只读取该工作流及其必要参考。表中是最少输入，不将可省略时间或来源重新变成必填；参数以当前叶 schema 为准。

| 用户表达／目标 | 工作流 | 必要输入与下一步 |
| --- | --- | --- |
| “安装并配置 Skill”“检查 Skill 是否可用” | [初始化与运行](reference/runtime.md) | 检测运行时；缺少时按授权补装并复验，未就绪不能宣称可用 |
| “帮我接入 Android 推送”“升级工程里的 SDK” | [SDK 集成](sub-skills/jpush-integration.md) | 工程路径、目标平台与变更范围；先检测和生成计划，批准后才修改 |
| “这个工程收不到消息”“分析这份日志” | [工程／日志诊断](sub-skills/jpush-diagnostics.md) | 工程路径或日志；先检查证据，不先改配置或发消息 |
| “账号有多少应用”“哪些是 VIP”“华为通道启用了吗” | [应用资产](sub-skills/jpush-apps.md) | 账号授权；应用详情需 AppKey 或可唯一识别的应用 |
| “给这个设备发通知／自定义消息” | [单设备推送](sub-skills/jpush-push.md) | AppKey、RID；内容与策略可补充或采用工具默认，展示摘要再确认 |
| “这条消息有没有送达”“查消息统计” | [消息统计](sub-skills/jpush-messages.md) | AppKey、MSGID；读取实际返回的分组和可用性 |
| “查这条消息在这个设备的链路” | [设备生命周期](sub-skills/jpush-messages.md#指定设备消息生命周期) | AppKey、MSGID、RID；查询可能消耗额度，不自动轮询 |
| “近七天推送效果”“昨天新增用户”“API调用量” | [应用报表](reference/query-guide.md#应用报表与折损) | AppKey；固定近七天结果，按实际日期取值，不伪装任意时间查询 |
| “华为 category 怎么填”“找集成指南”“这个参数是什么意思” | [知识／官网查询](sub-skills/jpush-knowledge.md) | 问题关键词、平台或官网链接；公开文档无需登录 |
| “Android SDK 最新版与变更是什么” | [版本查询](sub-skills/release-monitoring.md) | 平台及 JPush/JCore／插件；读取更新日志并区分公告与正式发布证据 |

## 消歧与任务衔接

- SDK 接入／升级是工程变更；CLI 安装／升级是工具管理。用户只说“升级”且上下文无法区分时，再确认对象。
- “收不到消息”有 MSGID＋RID 且明确查设备链路时走生命周期；有工程或日志时先诊断；只有 MSGID 且问整体效果时查统计。仍无法确定时只问缺少的目标或证据，不把所有工具依次调用一遍。
- 询问字段含义、厂商配置或推送策略先查说明，不视为发送授权。用户要求实际发送时才进入摘要与确认流程；仅填写厂商参数不自动切换通道。
- 查询消息整体效果与查询指定设备链路分别处理；用户明确要求两者时组合查询并分开解释，注意生命周期额度。
- 先诊断再按用户要求修复。读工程、改文件、执行构建和发送推送按各自授权范围处理，不把分析请求扩展成改动。
- 复用上下文已明确的应用、设备、平台及时间，只追问执行必需且缺失或冲突的信息。同名应用无法唯一确定时让用户选择；不任选第一项。

[JPush 工具速查](reference/jpush-tools.md)由 Core 注册表生成；需要参数时读取当前叶 schema，不直接调用官网 HTTP 接口。


## 查询与结果

应用、消息和报表按[查询对照表](reference/query-guide.md)选择接口或组合，避免把消息元信息当成统计结果。命令速查见[CLI 工具表](reference/jpush-tools.md)，示例见[业务场景](reference/scenarios.md)。复用用户已明确的应用、设备、时间和范围，只澄清执行必需且缺失或冲突的信息。

登录仅在需要账号的查询或推送时执行。本地工程/日志诊断、公开文档检索不要求登录。工程读取、修改、构建和推送各按用户授权范围执行；发送前展示摘要并确认同一摘要，只提交一次，不因结果不明自动重发。

解释 status、data、warnings、error、meta 与退出码。空集不等于零，unknown / unverified 不等于失败或已支持；静态分析完成不代表设备注册或消息送达。统计范围、分页和缺失项按命中工作流说明，不编造字段或累计结果。


正式版默认在在线业务成功后检查并安装同一主次版本的稳定补丁，成功检查缓存 24 小时。使用 `jiguang-cli auto-update disable` 持续关闭，`enable` 恢复，`status` 查看最近结果，`run` 按当前策略执行。独立 Skill 可用 `node "<Skill目录>/scripts/runtime.mjs" auto-update status` 及相同子命令。市场目录由原渠道更新，旧包无完整性依据或安装文件已修改时暂停。新版下次调用生效，重新加载 Skill。

## 上手示例

安装成功或用户询问如何开始时，按其目标选两三条，不在每次调用重复展示：

- “检查这个 Android 工程的极光推送集成，先给出问题和建议。”
- “查询这个应用的 VIP 状态与厂商通道启用情况。”
- “查询这条消息在指定 RID 上的生命周期。”
- “给这个 RID 发一条通知，先让我确认发送摘要。”

这些是提问示例，不代表已获工程修改、构建或发送授权。完整目标、参数及结果解释见[业务场景](reference/scenarios.md)。
