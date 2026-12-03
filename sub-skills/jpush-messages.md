# 单消息查询

查询消息基本信息、汇总统计、平台通道数据和四阶段折损，统一使用 `jpush stats get` / `jiguang-cli jpush stats get`。常用查询及解释见[查询对照表](../reference/query-guide.md)。

1. 复用明确应用与消息ID；最少app与message。默认北京时间含今天近七个自然日定位。用户可指定sendTime或start/end，二者互斥；不要求用户重复提供可省略条件。
2. 由Core内部定位同一消息的真实发送时间和来源，自动识别通知、通知＋自定义、通知＋应用内提醒、应用内消息、自定义、实时活动，不要求Agent先调用其它查询工具。
3. 按message、summary、reminder、details、loss分组报告；parts区分已取得和暂不可用。不重复相加平台/通道/总计，不补零，不展示达成数。
4. loss仅四阶段总数；四项明确为0时省略loss与明细告警，null/暂不可用不能解释为无折损。按消息实际类型保留相关统计分组；汇总与明细不重复相加。更多明细提示前往meta.links.portal；请求失败、权限不足、限流或取消分别报告，不改来源或扩大范围绕过。
5. 不调用已下架命令，不为查数发送推送；工程和设备原因按证据转到诊断工作流。

## 指定设备消息生命周期

用户明确提供AppKey、消息ID和RID并要求查设备链路时，使用 `jpush messages lifecycle` / `jiguang-cli jpush messages lifecycle`，字段为app、message、rid，不需要发送时间。消息ID保持十进制字符串，不能转成JS数字。与stats get的聚合统计分开；不自动连查、不通过发送新消息来验证。

- 请求只提交一次，响应丢失、超时或取消不能自动重试；查询可能已消耗官网额度。只读查询也可能消耗额度，不自动重试。
- 非VIP应用当前每日3次，与官网按应用共享。quota.remaining为本次成功后的剩余次数，0仍表示此次成功；REMOTE_QUOTA_EXCEEDED表示额度已用完，展示错误中的官网链接，进入应用“开通VIP/联系商务”。不猜配额重置时区，不把null解释为无限次；quota.state才是判断依据。
- 仅按实际返回分组解释设备、SDK版本和官网链路事件；receiveTime有部分通道受理时间兜底，失败事件也可能有时间，不据此断言设备已送达、展示或点击。无记录不等于未发送；总量效果另用stats get且只在用户需要时调用。
- RID错误/不属于应用、消息不存在、权限不足和额度耗尽分别报告，不换应用、设备或账号绕过。不返回厂商channelToken、原始消息体或授权凭据。

对外字段统一为外层data.messageId和data.rid，msgLifecycle仅保留链路事件，不重复返回msgId或messageId。输入仍为CLI --message/--rid；不要把官网内部msgId当作公开字段名。

生命周期展示优先使用 `timeline`，按提交极光、通道提交、通道接收报告顺序解释。`succeeded` 是对应提交阶段成功，`failed` 是通道报告失败，`unconfirmed` 表示暂无证据；`reported` 仅有官网时间记录，不证明终端送达、展示或点击。原始 `msgLifecycle` 保留供核对，不重复累计。`recordStatus=device-records-unavailable` 仅说明缺少该RID的通道证据，不能断言它不是推送目标。不得根据平台策略汇总替代实际通道明细。

生命周期的meta.links.portal直达当前环境消息查询页；quota.upgradeUrl单独用于应用概览/VIP入口，不混用。时间线节点优先展示channelName，缺失时保留channel原值，不猜中文名；reported仍只是官网链路报告，不代表终端送达。

新发消息返回5010时可能尚在同步，通常可等待约10–30秒后由用户决定是否再查，不保证30秒内可用；每次查询可能消耗非VIP额度，禁止自动轮询。持续无记录时核对MSGID和官网保留范围，不能断言推送未发生。非VIP统计查询遇权限拒绝时，说明可能涉及官网历史可见范围并引导官网/VIP核对；不将所有403都解释为VIP限制，也不拒绝官网可见的非VIP广播消息。
