# 厂商推送：REST参数透传与失败分析

用户明确要求厂商发送、指定分类/模板/厂商分发策略，或需要使用最新REST厂商字段时读取。本能力仅向一个RID发送；普通验证推送无需填写厂商参数。先读取当前 `jpush push send` / `jiguang-cli jpush push send` schema，安装版本不支持时不要拼接旧参数。

## 唯一厂商参数入口

CLI使用 `--vendor-options '<JSON对象>'` 或 `--vendor-options-file <本地UTF-8文件>`，两者互斥。对象内容就是REST API的 `options.third_party_channel` 值，不包含外层options、pushBody、受众或完整REST请求。CLI仍通过官网登录授权，用户不提供MasterSecret或厂商密钥。发送输入会随原有私有发送记录保存在本机（文件0600），过期未确认草稿在下次生成摘要时清理，已领取记录超过7天后在后续维护时清理，不保证定时删除；勿将凭据放入厂商参数。

**默认与权限**：CLI显式补齐已支持通道的jpush下发策略，不继承官网默认；VIP与非VIP相同。完整、精确的jpush基线只要求各平台原发送权限；实际启用的厂商透传仍要求该消息类型高级策略权限。未知字段不能绕过权限，原官网网页登录逻辑不变。all展开为android/ios/hmos并逐项判权，不包含快应用。

只填分类、channel_id或模板不代表选择厂商路由。未提供本次消息类型适用的显式策略，摘要会列入inactiveVendors并提示补充；确认继续默认规则仍走极光，未启用的厂商参数不参与最终请求。显式选择的厂商保留用户原字段/类型，不猜分类、模板或权益；未选的其它通道仍jpush。

仅维护这一套厂商协议，不再使用旧 `--vendors`、`--delivery-policy` 或 `notificationChannel` / `businessCategory` / `template` 等自定义转换字段。工程集成命令中的 `--vendors` 与本发送能力无关，继续按其schema使用。`businessType` / `--business-type`仍表示Android通知系统/运营类别，省略不注入classification；它不是notification/custom消息类型。

结构边界：32KiB、16层、4096节点，整数限JS安全范围；重复键与污染键拒绝。传入的原始参数和最终effectiveVendorOptions都在摘要中，差异必须向用户说明。通知与纯自定义消息分别校验：Android通知使用distribution/distribution_fcm；Huawei/Honor自定义使用distribution_customize；Harmony通知和自定义都用hmos.distribution。其它厂商自定义的通知策略字段不当成自定义策略；未来厂商/字段最终由服务端验证，不宣称后端已经支持。

Harmony厂商通知另外需要业务category（进入notification.hmos.category），纯自定义消息不使用通知category。默认Harmony极光不要求厂商分类。iOS通知开发APNs默认，生产显式声明；不能把CLI QA/PRO当成APNs环境。

## 按Portal字段补充配置

各厂商的页面名称、实际JSON字段、类型、选项、条件必填和填写来源统一读取[厂商字段填写对照](vendor-fields.md)，该表由Core同一份元数据生成。不能把页面出现的每个字段都要求必填。小米/vivo模板变量依赖模板ID，OPPO notify_level依赖category；其余按场景可选，省略不自动填正式/测试、强提醒、分类或模板。

推送摘要中的vendorGuidance包含deviceState、recommendedVendor、guideVendor、channelState、fields和issues。先向用户说明当前极光默认规则，再按设备推荐展示对应厂商的填写选项及格式；用户选择厂商策略后才使用厂商参数。guideVendor优先对应用户明确指定的单一厂商，不能拿设备品牌推荐覆盖用户选择；多个厂商按字段表逐个解释。查询失败或品牌未知时请用户明确厂商，不从RID字面值、设备型号或历史消息猜测。该提示不调用check排查接口、不消耗其免费次数，不输出厂商Token；通道状态不代表厂商权益/Token有效或实际送达。

需要补充时先问消息类型、业务场景、下发策略和是否使用模板，再只列适用字段；已提供的有效配置不重复索要。Huawei/Honor纯自定义不强加通知importance；不因为页面有category输入框就认定所有自定义消息必填分类。分类、私信和测试对象值须用户明确。

## Agent如何协助

1. 复用用户明确的AppKey、单RID、平台、notification/custom与发送授权；先生成摘要，不自动确认发送。
2. 默认推送可省略vendorOptions，Core生成强制极光基线。需要厂商能力时询问实际厂商、业务场景、通道ID/模板ID和变量；不猜ID、类别、强提醒或权益，不根据发给一个RID推断私信。
3. 用户给了厂商JSON时保留字段、类型和大小写；缺少协议依据时查看[REST API厂商参数](https://docs.jiguang.cn/jpush/server/push/rest_api_v3_push)，不要把本页示例当成完整最新必填表。
4. 可以用apps get辅助查看极光侧androidVendorChannels，不读取/输出厂商凭据。运行时对已知通道检查启用状态；新厂商不受本地枚举限制，交由服务端识别，不宣称已确认该厂商启用。
5. 不查询厂商权益；权益、模板审核及设备环境由应用维护者准备，服务端/厂商最终校验。通道启用不证明权益、设备注册、送达或展示。
6. 先展示摘要，用户确认后只提交一次。服务端拒绝时说明协议/参数可能不支持，请用户提供脱敏错误码；不要静默换字段、厂商或重发。outcome-unknown不得当成失败重发。

## 示例：华为通知

下面仅演示原始协议结构，实际分类值须来自用户业务及当前官方规则，不是通用默认值：

```json
{
  "huawei": {
    "category": "<真实业务分类>",
    "distribution": "first_ospush"
  }
}
```

将对象存为vendor-options.json，先生成待确认摘要：

```bash
jiguang-cli jpush push send --app <AppKey> --rid <RID> --platform android --message-type notification --vendor-options-file ./vendor-options.json
```

核对完整摘要并获得用户确认后执行：

```bash
jiguang-cli jpush push send --preview-id <摘要ID> --confirm
```

修改文件后必须重新生成摘要，不能用旧ID发送新内容。CLI同一输入为 `vendorOptions: {"huawei": {"category": "<真实业务分类>", "distribution": "first_ospush"}}`。不要把文件路径当作对象或让Agent读取无关文件。

## 示例：自定义消息与厂商策略

Huawei/Honor纯自定义消息使用distribution_customize，不能拿通知distribution代替。字段能否用于当前应用、消息类型以服务端与当前REST文档为准：

```json
{
  "huawei": {"distribution_customize": "secondary_push", "urgency": "NORMAL"}
}
```

发送时显式 `--message-type custom`。通知常见的distribution=first_ospush表示厂商优先，secondary_push表示在线极光/离线厂商；模板等特殊协议按官方说明填写，不能套用普通通知策略。

## 模板与新字段

小米模板中的mi_template_param按REST要求是JSON字符串，vivo模板中的vivo_template_param可以是对象；保留API要求的原类型，不统一转成字符串或自动反序列化。模板ID、变量和分类由用户提供；新必填字段直接补在对应厂商对象中，无需等待CLI新增自定义字段。中间网关与推送服务也必须支持该字段，透传不代表后端已经实现任意新能力。

厂商参数适用于Android和Harmony（仅hmos对象）；iOS通知不使用厂商子树。透传不会改变单RID、平台、消息类型、iOS环境、账号权限和外层请求白名单；不接收完整推送体或用它扩大为广播。

## 结果与失败分析

accepted只表示接口受理，pending-approval等待官网审核，outcome-unknown不能自动重发。有消息ID时使用stats get组合查询概要、通道和折损；详细失败前往返回的官网链接查看。收集AppKey、消息ID、发送时间、厂商、失败阶段、错误码及脱敏说明，不要求Token、厂商密钥、验证码或完整请求日志。没有设备证据不得宣称送达/展示成功。

## 完整业务JSON与文件

--input-json / --input-file二选一，不能与--app、--rid、--vendor-options等字段旗标混用，不接收完整Portal请求。示例：

```json
{
  "app": "<AppKey>",
  "rid": "<RID>",
  "platform": "all",
  "messageType": "notification",
  "title": "验证通知",
  "content": "验证内容",
  "iosEnvironment": "development",
  "vendorOptions": {"xiaomi": {"distribution": "first_ospush", "channel_id": "<用户提供>"}}
}
```

`push send --input-file ./push.json`仍只生成摘要；业务文件不接受previewId或confirm。文件不存在、不可读、非普通文件、非法UTF-8/JSON、重复键、超限和字段冲突均会报错且不打开官网会话。

## 摘要中的配置完整性

发送前固定展示`vendorGuidance.configuration`，规则见[单设备工作流](../sub-skills/jpush-push.md#厂商补参与风险发送前固定展示)。`missingRequired`缺项会在确认提交前再次检查；`recommendations`只建议补全，由用户明确补充或按当前配置继续。`unverified`不表示验证通过。字段格式及已知通知依赖由[厂商字段表](vendor-fields.md)统一生成，不在Skill另维护一份条件表。

即使没有本地已知缺项，也要提示配置不完整可能影响厂商投递或展示，不能回答“无需补充其它必填参数”。只展示当前消息类型适用的建议；不猜业务分类、提醒级别、测试/正式或模板ID，不承诺设备送达。

纯自定义消息的默认Android厂商策略仅包含 `huawei.distribution_customize=jpush`、`honor.distribution_customize=jpush`；含Harmony时另含 `hmos.distribution=jpush`，不自动添加通知专用 `distribution/distribution_fcm`。CLI与网关须配套更新；旧网关会把新默认自定义向量按高级策略判权，可能拒绝非VIP账号。通知默认不变，显式厂商策略和额外业务字段仍按现有权限验证，不因本修复放宽。
