# 厂商参数填写对照

由Core厂商引导元数据生成，运行 `npm run skills:sync` 更新。依据Portal截图及push3-portal-frontend提交43b82e9b130ddb7f78ed8e16b824741cb2d71335的specialSetting.vue与common-util.ts核验；字段名以实际提交映射为准。页面未选项默认未定义，CLI不擅自填写、猜分类、申请权益或自动切换通道。

先确定通知/纯自定义、真实业务类别、下发策略，再询问对应字段。表中列出的字段并非全部必填；条件必填与可选分开。厂商平台权益/审核/模板由维护者准备，CLI只核验极光侧通道启用状态，不索取厂商密钥。参数继续原值透传，未来字段由服务端验证，不按此表硬编码拒绝。

JSON入口为vendorOptions.<厂商>（CLI --vendor-options/--vendor-options-file）。只填分类、渠道或模板不会启用厂商；通知显式distribution，Huawei/Honor自定义显式distribution_customize，未选仍走极光。正式/测试字段0/1不是QA/PRO环境。模板和分类示例必须由用户替换成真实配置。

## 发送前配置完整性

摘要vendorGuidance.configuration必须随厂商摘要主动展示：selectedVendors、providedFields、missingRequired、recommendations、unverified、riskMessage与nextAction。不能等用户追问，也不能把canProceed=true说成厂商条件完整或送达保证。已填原值及未生效参数继续核对摘要vendorOptions/effectiveVendorOptions/inactiveVendors。

- incomplete / canProceed=false：已知条件必填缺项，不能提交，补齐后重新生成摘要。
- review-required / canProceed=true：仍须展示建议补充项、格式、影响及无法核验事项；用户可以补充后重新确认，或明确按当前配置发送。建议项不能一律硬设为必填。
- not-selected：未启用厂商策略，保持默认通道，不因推荐或只填写厂商参数自动换通道。

以下条件来自同一Core依赖表，只检查实际启用的通知厂商；纯自定义不套用通知依赖。

| 厂商 | 已填写 | 需补齐 | 格式 |
| --- | --- | --- | --- |
| xiaomi | mi_template_param | mi_template_id | 模板ID字符串 |
| vivo | vivo_template_param | vivo_template_id | 模板ID字符串 |
| vivo | vivo_template_id | vivo_push_type | 数字；Portal模板场景使用4 |
| oppo | notify_level | category | 真实业务类别字符串 |

未使用模板/私信场景时，不要求补整套模板参数。未知厂商、字段或枚举值继续原值透传并提示服务端校验，不因本字段表缺少说明而拒绝。缺少回执配置主要影响回执观测，不等于消息未送达；缺少分类、渠道、提醒或对象配置的影响分别说明，不能笼统承诺一定失败或一定送达。

固定提示：极光侧通道启用不代表厂商侧分类权益、模板或设备条件均已满足。业务字段不完整可能导致厂商拒绝、影响投递或通知展示；CLI校验通过不是送达保证，以服务端和厂商返回为准。

## 小米（xiaomi）

| Portal名称 | JSON字段（vendorOptions.xiaomi下） | 类型 | 用途/来源 | 格式/选项 | 填写条件 |
| --- | --- | --- | --- | --- | --- |
| channel_id | channel_id | string | 小米通知类别标识，取应用已配置渠道ID | 例如 "113452"；保留字符串 | 可选；不填则不注入该字段 |
| template_id | mi_template_id | string | 小米已审核消息模板ID | 例如 "用户模板ID" | 填写mi_template_param时需同时提供 |
| template_param | mi_template_param | json-string | 小米模板变量，键须与模板一致，值为字符串 | JSON字符串，例如 "{\"name\":\"张三\"}" | 可选；不填则不注入该字段 |

## 华为（huawei）

| Portal名称 | JSON字段（vendorOptions.huawei下） | 类型 | 用途/来源 | 格式/选项 | 填写条件 |
| --- | --- | --- | --- | --- | --- |
| channel_id | channel_id | string | 应用自定义通知渠道标识，由应用维护者提供 | 字符串；通知适用 | 可选；不填则不注入该字段 |
| importance | importance | string | 通知提醒级别 | LOW / NORMAL / HIGH；通知适用，不自动选择HIGH | 可选；不填则不注入该字段 |
| urgency | urgency | string | 纯自定义消息投递优先级 | NORMAL / HIGH；纯自定义适用 | 可选；不填则不注入该字段 |
| category | category | string | 真实业务分类；涉及自分类权益需在华为平台准备，CLI不核验或猜测 | 字符串，由真实业务及华为配置确定；不因单RID自动选IM | 可选；不填则不注入该字段 |
| target_user_type | target_user_type | integer | 正式/测试推送标识，与CLI QA/PRO、iOS环境无关 | 数字0=正式推送，1=测试推送 | 可选；不填则不注入该字段 |
| receipt_id | receipt_id | string | 已在华为平台配置的回执地址标识，不是回执URL | 配置ID字符串，由应用维护者提供 | 可选；不填则不注入该字段 |

## 荣耀（honor）

| Portal名称 | JSON字段（vendorOptions.honor下） | 类型 | 用途/来源 | 格式/选项 | 填写条件 |
| --- | --- | --- | --- | --- | --- |
| importance | importance | string | 荣耀通知分类/提醒级别 | LOW / NORMAL；通知适用 | 可选；不填则不注入该字段 |
| target_user_type | target_user_type | integer | 正式/测试推送标识 | 数字0=正式推送，1=测试推送；Portal按场景显示 | 可选；不填则不注入该字段 |

## OPPO（oppo）

| Portal名称 | JSON字段（vendorOptions.oppo下） | 类型 | 用途/来源 | 格式/选项 | 填写条件 |
| --- | --- | --- | --- | --- | --- |
| channel_id | channel_id | string | 应用通知栏通道ID | 字符串，由应用维护者提供 | 可选；不填则不注入该字段 |
| category | category | string | 通知类别名 | 字符串 | 填写notify_level时必填 |
| notify_level | notify_level | integer | 通知栏消息提醒等级 | 数字1=通知栏；2=通知栏+锁屏；16=通知栏+锁屏+横幅+震动+铃声 | 可选；不填则不注入该字段 |
| private_msg_template_id | private_msg_template_id | string | 已审核的私信模板ID；不能因单RID推断为私信 | 模板ID字符串，使用模板时由维护者提供 | 可选；不填则不注入该字段 |
| private_title_parameters | private_title_parameters | object | 私信标题模板变量 | JSON对象，例如 {"name":"张三"} | 可选；不填则不注入该字段 |
| private_content_parameters | private_content_parameters | object | 私信正文模板变量 | JSON对象，例如 {"order":"123"} | 可选；不填则不注入该字段 |

## vivo（vivo）

| Portal名称 | JSON字段（vendorOptions.vivo下） | 类型 | 用途/来源 | 格式/选项 | 填写条件 |
| --- | --- | --- | --- | --- | --- |
| pushMode | push_mode | integer | 正式/测试推送模式 | 数字0=正式推送，1=测试推送；JSON字段为push_mode | 可选；不填则不注入该字段 |
| category | category | string | 消息二级分类标识 | 字符串，由真实业务及vivo配置确定 | 可选；不填则不注入该字段 |
| template_id | vivo_template_id | string | 已审核消息模板ID | 模板ID字符串；Portal填写模板ID时还提交vivo_push_type=4 | 填写vivo_template_param时需同时提供 |
| template_param | vivo_template_param | object | 模板填充变量，值为字符串 | JSON对象，例如 {"name":"张三"}；不要转为小米JSON字符串格式 | 可选；不填则不注入该字段 |
| callback_id | callback_id | string | 已配置的送达回执标识，不是URL | 配置ID字符串，由维护者提供 | 可选；不填则不注入该字段 |
| reminderLevel | reminderLevel | integer | 仅对系统消息生效的提醒方式 | 数字0=默认强提醒；1=静默提醒；大小写保留reminderLevel | 仅系统消息适用；按真实业务确认，省略沿用厂商默认 |

## 文件输入示例

以下为通知的业务配置文件，需把占位值替换成真实信息；distribution显式选择厂商通道，用户确认后才发送。

```json
{
  "app": "<AppKey>",
  "rid": "<RID>",
  "messageType": "notification",
  "title": "测试通知",
  "content": "测试内容",
  "platform": "android",
  "vendorOptions": {
    "huawei": {
      "distribution": "first_ospush",
      "category": "<真实业务分类>",
      "importance": "NORMAL",
      "target_user_type": 1
    }
  }
}
```

各厂商vendorOptions片段如下，只使用目标厂商对应片段；这些示例不是必填字段集合。小米示例不要求使用模板；如使用，mi_template_param须按JSON字符串传入。

```json
{
  "xiaomi": {
    "distribution": "first_ospush",
    "channel_id": "<已配置渠道ID>",
    "mi_template_id": "<模板ID>",
    "mi_template_param": "{\"name\":\"张三\"}"
  },
  "huawei": {
    "distribution": "first_ospush",
    "category": "<真实业务分类>",
    "importance": "NORMAL",
    "target_user_type": 1,
    "receipt_id": "<已配置回执ID>"
  },
  "honor": {
    "distribution": "first_ospush",
    "importance": "NORMAL",
    "target_user_type": 1
  },
  "oppo": {
    "distribution": "first_ospush",
    "channel_id": "<通知渠道ID>",
    "category": "<真实业务类别>",
    "notify_level": 1,
    "private_msg_template_id": "<私信模板ID>",
    "private_title_parameters": {
      "name": "张三"
    },
    "private_content_parameters": {
      "order": "123"
    }
  },
  "vivo": {
    "distribution": "first_ospush",
    "push_mode": 1,
    "category": "<真实业务分类>",
    "vivo_template_id": "<模板ID>",
    "vivo_template_param": {
      "name": "张三"
    },
    "vivo_push_type": 4,
    "callback_id": "<已配置回执ID>",
    "reminderLevel": 0
  }
}
```

`--vendor-options-file`仅接收厂商对象（上例vendorOptions内容）；完整业务文件使用`--input-file`。已有raw JSON接口继续遵循其REST协议，不把业务文件直接当作REST请求体。

## 注意事项

- 小米mi_template_param是JSON字符串；vivo/vivo_template_param和OPPO模板参数是JSON对象。保留字符串变量值，不把所有模板统一转换。
- vivo使用模板时按Portal同时提供vivo_push_type:4；顶层businessType:system生成options.classification:1，marketing生成0，不放进huawei子树。
- 华为纯自定义使用urgency而非通知importance；荣耀纯自定义不套通知importance。小米/OPPO/vivo特殊通知字段不强加给纯自定义。
- Harmony通知分类是顶层category（进入notification.hmos.category），与Huawei Android的vendorOptions.huawei.category分开。
- RID设备引导仅为推荐；设备未知/识别失败请用户确认，不能通过设备型号猜分类。通道启用不等于Token有效、厂商权益已开通或推送送达。
