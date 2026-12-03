# 业务场景示例

由 examples.json 与产品输入契约生成，所有 AppKey、消息 ID 和时间均为合成值；需官网账号的业务查询使用已获授权的应用和明确的查询窗口。执行前检查对应命令的 schema；需要登录或分页时按工作流处理。

## 应用列表

用户提问：这个账号有哪些应用？

[工作流](../sub-skills/jpush-apps.md)

最少输入：已有账号授权，无需先提供 AppKey。

执行步骤：读取应用列表，需完整清单时按分页继续并去重。

以下命令仅演示该流程的一步；业务调用通过随包运行入口执行，路径与标识需替换为用户授权的真实目标。

```bash
jiguang-cli jpush apps list --page 1 --page-size 20 --json
```

完成判断：报告实际已查询范围与完整性；本页数量不是全账号总数。

下一步：需要查具体应用时，在用户给定或唯一匹配后查询详情。

## VIP 应用列表

用户提问：这个账号有哪些 VIP 应用？

[工作流](../sub-skills/jpush-apps.md)

最少输入：已有账号授权，无需先提供 AppKey。

执行步骤：按 VIP 条件查询，核对分页与返回的 VIP 状态。

以下命令仅演示该流程的一步；业务调用通过随包运行入口执行，路径与标识需替换为用户授权的真实目标。

```bash
jiguang-cli jpush apps list --page 1 --page-size 20 --vip true --json
```

完成判断：展示 VIP 状态和到期信息；unknown 不归为非 VIP。

下一步：对多个同名应用先确认目标，不自行切换账号。

## 消息统计

用户提问：这条消息的发送和送达情况是什么？

[工作流](../sub-skills/jpush-messages.md)

最少输入：AppKey、MSGID；发送时间和来源可省略。

执行步骤：按消息统计工作流读取同一消息的实际分组与 parts 状态。

以下命令仅演示该流程的一步；业务调用通过随包运行入口执行，路径与标识需替换为用户授权的真实目标。

```bash
jiguang-cli jpush stats get --app 000000000000000000000000 --message 1234567890 --json
```

完成判断：区分汇总、明细和折损，不重复相加；无记录不等于未发送。

下一步：用户需要指定设备链路且提供 RID 时，再查询生命周期。

## 周期推送报表

用户提问：这个应用近七天推送效果如何？

[工作流](../reference/query-guide.md)

最少输入：AppKey。

执行步骤：读取固定近七天每日推送报表，展示实际查询窗口与采集时间。

以下命令仅演示该流程的一步；业务调用通过随包运行入口执行，路径与标识需替换为用户授权的真实目标。

```bash
jiguang-cli jpush reports push --app 000000000000000000000000 --json
```

完成判断：按日原值报告；今天是截至采集时刻的数据，缺失不补零。

下一步：只关心昨天时取返回的昨日行，不声称接口支持任意范围。

## 查询官网鸿蒙集成文档

用户提问：在哪里看鸿蒙集成指南？

[工作流](../sub-skills/jpush-knowledge.md)

最少输入：检索关键词；公开文档无需账号。

执行步骤：先搜索，再对相关官网候选执行 docs read 读取正文。

以下命令仅演示该流程的一步；业务调用通过随包运行入口执行，路径与标识需替换为用户授权的真实目标。

```bash
jiguang-cli jpush docs search --query 鸿蒙集成 --json
```

完成判断：根据正文回答并附来源；搜索标题和摘要不是核验完成。

下一步：正文截断时按 nextOffset 读取相关部分；未命中不等于官网没有。

## 指定设备消息生命周期

用户提问：查这条消息在这个 RID 上的处理链路。

[工作流](../sub-skills/jpush-messages.md)

最少输入：AppKey、MSGID、RID；不需要发送时间。

执行步骤：按生命周期工作流单次查询，解释实际 timeline 与 quota。

以下命令仅演示该流程的一步；业务调用通过随包运行入口执行，路径与标识需替换为用户授权的真实目标。

```bash
jiguang-cli jpush messages lifecycle --app aaaaaaaaaaaaaaaaaaaaaaaa --message 45035996434874292 --rid registration123 --json
```

完成判断：提交或通道报告不等于终端送达；无记录不等于未发送。

下一步：额外查询可能消耗额度，先由用户决定，不自动轮询或重试。

## 接入前检测工程

用户提问：帮我给这个 Android 工程接入推送。

[工作流](../sub-skills/jpush-integration.md)

最少输入：工程路径、目标平台及接入范围；本命令仅展示检测步骤。

执行步骤：先检测平台与依赖，再按 integration plan 的 schema 生成计划。

以下命令仅演示该流程的一步；业务调用通过随包运行入口执行，路径与标识需替换为用户授权的真实目标。

```bash
jiguang-cli jpush project detect --project ./demo --json
```

完成判断：识别工程及限制，不把检测完成称为 SDK 接入完成。

下一步：展示计划和变更范围，批准后 apply；构建需要相应授权。

## 诊断已有日志

用户提问：帮我分析这份收不到消息的日志。

[工作流](../sub-skills/jpush-diagnostics.md)

最少输入：用户授权读取的日志路径。

执行步骤：读取诊断 findings，先汇总 ERROR，再区分 WARN 和 INFO，按 rule ID 补查知识。

以下命令仅演示该流程的一步；业务调用通过随包运行入口执行，路径与标识需替换为用户授权的真实目标。

```bash
jiguang-cli jpush doctor --mode logs --log ./jpush.log --json
```

完成判断：结论有证据和位置；证据不足保留 unverified，不擅自改工程。

下一步：补充缺少的证据；用户要求修复时再说明改动与验证范围。

## 查询厂商字段含义

用户提问：华为 category 应该怎么填？

[工作流](../sub-skills/jpush-knowledge.md)

最少输入：厂商、字段名及消息类型（影响答案时补充）。

执行步骤：搜索并读取相关官网正文，结合厂商字段说明解释格式、条件和影响。

以下命令仅演示该流程的一步；业务调用通过随包运行入口执行，路径与标识需替换为用户授权的真实目标。

```bash
jiguang-cli jpush docs search --query "华为 category" --json
```

完成判断：给出有来源的填写建议，不把通道启用视为权益或送达保证。

下一步：咨询不构成推送授权，不生成摘要或发送消息。

## 查询 SDK 公告与更新日志

用户提问：Android JPush 最新版本和变更是什么？

[工作流](../sub-skills/release-monitoring.md)

最少输入：平台与 JPush/JCore 或插件；此例已明确 Android JPush。

执行步骤：查找并读取平台更新日志，说明官网版本、日期和变更，按来源工作流核对发布证据。

以下命令仅演示该流程的一步；业务调用通过随包运行入口执行，路径与标识需替换为用户授权的真实目标。

```bash
jiguang-cli jpush docs search --query "Android JPush 更新日志" --json
```

完成判断：搜索结束不是核验完成；未核验正式包仓库时仅称官网最新公告版本。

下一步：缺少证据时明确无法确认，不把 unobserved 当作没有新版本。
