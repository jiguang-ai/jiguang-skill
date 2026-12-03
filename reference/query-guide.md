# 常用查询与直接推送

先匹配用户目标，读取当前 CLI schema。只使用实际注册的工具；不拼接Portal URL、原始JSON或授权头。

| 用户目标 | 命令（省略jiguang-cli jpush） | 返回与限制 |
| --- | --- | --- |
| 账号应用/VIP数量 | `apps list` | 当前账号可见范围，完整翻页，VIP未知单列 |
| 应用基本配置、Android厂商启用情况 | `apps get` | 启用/未启用/unknown，不返回厂商密钥；配置不证明SDK已正确集成 |
| 查看某条消息、送达展示点击、平台通道和折损 | `stats get` | 最少app与message；一个工具返回消息、汇总、明细分组和四阶段折损 |
| 指定MSGID＋RID的设备消息链路 | `messages lifecycle` | app、message、rid必填；单次请求，与官网共享非VIP额度；受理时间不证明送达 |
| 应用级折损 | `overview loss` | 仅step1TotalCount～step4TotalCount；详细原因前往meta.links.portal |
| 最近七天推送效果 | `reports push` | 每日任务、有效目标、发送、送达、展示、点击；没有达成数 |
| 最近七天用户统计 | `reports users` | 每日新增、卸载、在线、活跃，沿用每日原值，不自行累计 |
| 最近七天Push API调用情况 | `reports api-calls` | 每日调用次数/峰值/超频次数/超频峰值；不混入其它API类别 |

## 单消息查询

查询消息聚合效果只调用 `jiguang-cli jpush stats get`，不再组合已下架的消息列表、消息详情、独立统计明细或折损工具。Core内部完成同一app、消息ID、真实发送时间和来源的定位及组合。

- 只给app与message时默认北京时间近七个自然日；指定sendTime时不能同时给start/end。用户给定范围则使用该范围，不伪造当前发送时间。
- 自动识别通知、通知＋应用内提醒、应用内消息、自定义、实时活动。按message.messageKind及details的实际分组展示；不把通知＋提醒混成通知总数。
- 展示“基本信息＋汇总＋所需平台/通道统计＋四阶段折损”。details保持分组，不将总计与明细重复相加；reminder是提醒部分，不与通知统计混加。
- parts.summary/details为unavailable时保留已取得内容，说明统计暂不可用。null、缺失和零分别解释，未知不补零；限流/权限/会话/取消停止后续操作。
- 来源0=API、1=官网，不能按CLI入口推断来源。pushSuccessTime是后端按创建时间加有效期计算，不是设备送达时刻；PROCESSING可能已有送达，SUCCESS不证明全部设备收到。
- 聚合计数不证明指定设备状态。折损仅step1TotalCount～step4TotalCount，更细原因使用meta.links.portal官网链接，不拼造详情。

## 应用报表与折损

- `jpush reports push`：每日推送任务数、有效目标、发送、送达、展示、点击，不返回达成数。
- `jpush reports users`：每日新增、卸载、在线、活跃，沿用每日原值，不自行累计为周期去重人数。
- `jpush reports api-calls`：仅 Push API 每日调用次数、峰值、超频次数和超频峰值，不混入其它类别；粒度未确认不称 QPS。
- `jpush overview loss`：应用级四阶段计数，更多明细引导 `meta.links.portal`。与单消息 `stats get` 的折损范围不同，不混用或叠加。

以上工具最少且只需 app，不接受 start/end 时间选择。三个 reports 固定北京时间含今天七个自然日，按实际 `meta.queryContext.window` 与 `fetchedAt` 说明范围；今天只截至采集时刻。应用级折损按自身返回窗口解释，不把报表的固定七天口径强加给它。VIP 可见性、null、缺失与零分别处理，`scopeComplete` 与字段覆盖分别检查。多个应用逐个查询用户确认的范围，不声称批量工具或全账号未读取数据已完成。

## 时间、指标与覆盖

达成数不返回也不展示。API调用次数不是消息数，峰值粒度未确认不标QPS；原始比率单位和分母未确认不添加百分号。用户每日计数不跨日推导去重人数。单条消息的汇总与通道明细不可重复相加，不据已查询的部分消息推算全应用效果。

VIP未知不算非VIP，非VIP可能看不到RID等非广播记录；空值不证明没有推送。scopeComplete不代替分页、VIP可见性或字段覆盖检查。

## 推送摘要与确认

用户请求单RID推送时按[单设备推送工作流](../sub-skills/jpush-push.md)执行。业务参数调用jpush_push_send只生成待确认摘要，向用户归纳实际内容、平台、通道和iOS环境，用户确认后再传previewId与confirm:true。改配置要重做摘要和确认，不因提供RID或文件就自动确认。默认all仅Android/iOS/Harmony，Android/Harmony强制极光，iOS通知开发APNs；厂商参数没有适用策略时提示补充，确认默认仍走极光。

## 厂商业务配置

发送前读取[REST厂商参数透传与失败分析](vendor-push.md)。通过vendorOptions保留原字段/类型，不拼装完整Portal请求；已知通道仍检查极光启用状态，新厂商交服务端识别，不核验厂商平台权益。透传不绕过官网账号的消息类型、平台及高级策略权限。

## 设备链路与额度

明确查询某台设备的消息生命周期才使用messages lifecycle；流程及错误解释见[消息工作流](../sub-skills/jpush-messages.md#指定设备消息生命周期)。它不受stats get近七天定位参数影响，不组合自动查询，不自动重试。额度用完显示官网应用入口并引导“开通VIP/联系商务”，不是工具速率限流。

生命周期展示优先使用 `timeline`，按提交极光、通道提交、通道接收报告顺序解释。`succeeded` 是对应提交阶段成功，`failed` 是通道报告失败，`unconfirmed` 表示暂无证据；`reported` 仅有官网时间记录，不证明终端送达、展示或点击。原始 `msgLifecycle` 保留供核对，不重复累计。`recordStatus=device-records-unavailable` 仅说明缺少该RID的通道证据，不能断言它不是推送目标。不得根据平台策略汇总替代实际通道明细。
