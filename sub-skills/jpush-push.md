# 单RID推送：摘要与确认

查询、诊断意图不是发送授权。任何默认或自定义推送均先调用 `jiguang-cli jpush push send` 生成摘要；参数调用不会发送。不得为了省一步自动确认。

1. 复用用户提供的AppKey与单个RID，不支持广播、标签、别名、批量。messageType为notification或custom，默认notification；未提供的标题或正文分别使用默认值“设备通知”和“这是一条来自极光的设备通知。”，以实际返回的摘要为准。
2. 默认平台all，仅Android、iOS、Harmony；显式平台优先，不包含QuickApp。网关逐平台核验原有权限，不因RID只有一个就跳过平台权限；缺权限时请用户选择真实目标平台，不自动降级权限或平台。
3. 默认Android/Harmony强制极光通道，不随VIP改变。iOS通知默认开发APNs，生产须显式iosEnvironment=production / --ios-environment production；与CLI QA/PRO运行环境不同。纯自定义iOS生产组合仍不支持。
4. 厂商能力读取[厂商参数与消息协议](../reference/vendor-push.md)。只有明确的、适用于本次消息类型的下发策略才启用对应厂商参数；只填channel_id、category、模板或错用另一消息类型策略不能切通道。遇到inactiveVendors先提示补充策略；用户确认默认规则时仍走极光，不擅自启用厂商。
5. 给用户展示本次摘要：app、rid、title、content、messageType、platform/platforms、channels、iosEnvironment、effectiveVendorOptions、inactiveVendors及expiresAt。告知默认规则；用户要求Android/Harmony厂商或iOS线上时先补充配置、重新生成摘要。不得将“按方案实现”或“查询测试”当成真实推送确认。
6. 用户确认该摘要后，用同一个工具传 `{previewId, confirm:true}`；CLI为 `push send --preview-id <ID> --confirm`，不得同时夹带业务字段。配置变化、文件改动或新RID须重做摘要及确认。一次有效快照只提交一次，重复确认读取本地回执；过期重新核对，未知结果不生成新快照试探。
7. accepted只表示受理；pending-approval仍待审核，不能宣称发送或送达。获得messageId后按用户目标查询stats get，不默认消耗messages lifecycle额度。厂商权益、模板审核、设备注册由维护者准备，不能仅凭极光通道开启就宣称必达。

完整业务JSON支持 --input-json / --input-file，互斥且不与字段旗标混用；文件仅包含业务字段，不能嵌入确认。不提供或索取Token、MasterSecret、厂商密钥或验证码。

## RID厂商配置引导

先读取摘要vendorGuidance与[厂商填写对照](../reference/vendor-fields.md)。设备推荐不等于用户选择通道；默认仍是极光。明确展示检测状态、推荐厂商及极光侧通道状态；品牌未知或查询失败就询问用户。已指定厂商则按guideVendor解释字段，品牌不同仅提醒核对；多厂商逐一核对。根据通知/自定义、业务类别、策略和模板选择展示必填条件、格式和示例，不把所有可选字段设为必填，不擅自补HIGH、IM、测试/正式或模板ID。参数修改后重新生成摘要并取得确认。不可用生命周期/设备排查接口代替品牌提示查询，避免消费非VIP免费额度。

## 厂商补参与风险：发送前固定展示

只要摘要显式启用了厂商，首次展示时就必须读取并解释`vendorGuidance.configuration`，不能等用户问“还需要其它参数吗”：

1. 展示选中厂商及已填原值（结合vendorOptions/effectiveVendorOptions），标出inactiveVendors未生效参数。
2. 展示missingRequired的路径、条件、格式与影响。canProceed=false时停止提交，用户补齐后重新生成摘要。
3. 主动展示recommendations的未填适用字段、格式和具体影响，明确它们不是全部必填；无模板场景不索要整套模板。展示unverified及riskMessage，不说“无需其它参数”或“通道已启用就能送达”。
4. 建议项可由用户补充后重新确认，或明确选择“按当前配置发送”；沿用现有confirm:true确认同一摘要，不增加自动确认。未收到确认不发送，修改输入不复用旧摘要。

分类、渠道或对象缺失可能影响厂商校验、投递或展示，回执缺失主要影响观测，应按返回impact具体说明。纯自定义不强加通知字段；未知透传字段/值由服务端校验。不能把CLI校验通过当成配置完整、权益验证或送达保证。

## 按目标平台解释摘要

只精简展示，不改变请求的all/显式平台或授权范围。根据vendorGuidance.platform只提示目标平台：Android不展示iOS/APNs或鸿蒙category说明；iOS通知提示摘要中的开发/生产APNs，纯自定义不套APNs环境；Harmony通知的厂商配置才提示category。平台未知且请求all时才展示全平台兜底。
iOS的deviceState=not-applicable表示Android厂商推荐不适用，不要求选择厂商。Google/FCM仅推荐fcm，默认通道仍按摘要保持极光；无字段表时不得编造厂商必填字段。推荐与用户明确配置不同只提醒，不代改。
通用业务码1003表示参数被拒绝，不足以判断RID无效；按CLI受控错误码和业务码解释，不把所有参数错误归因设备。

明确非VIP应用选择当前消息类型适用的厂商优先/仅厂商策略（first_ospush/ospush）时，CLI在生成摘要及提交前拒绝并提示开通VIP；不自动改为极光通道。VIP未知或其它策略仍交服务端判权，不凭策略名推断权限。公开expiresAt使用北京时间ISO +08:00，与内部UTC截止时刻相同。

## 场景示例与完成标准

用户说“给这个 RID 发一条华为通知”：复用已明确的应用和 RID，按策略与厂商字段说明收集配置，先生成摘要。展示实际平台、通道、内容、已填字段、缺项与风险；缺少必填项时先补齐，再请用户确认同一摘要。只有完成该确认后才提交一次。

返回消息 ID 只表示本次请求已受理，不证明终端送达。用户仅要求发送时，报告受理状态与消息 ID 即结束；需要后续查询时按用户目标进入消息统计或生命周期，说明查询额度，不自动发送另一条消息或轮询。用户只问“华为 category 怎么填”时进入知识／厂商说明，不生成发送请求。


确认提交后，可用同一 `previewId` 调用 `jpush push receipt --preview-id <摘要ID> --json` 只读查看本地回执。只有受理状态才用 `messageQuery` 查询已有消息统计。待审或未知时不得从读取操作推导新的发送授权，也不要重复提交。
