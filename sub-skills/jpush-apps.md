# 应用资产与 VIP 查询

用于查询当前账号有多少应用、哪些应用是 VIP、应用权限及平台配置。接入 SDK 转到集成工作流；登录与工具故障读取[安装与运行](../reference/runtime.md)。

## 执行流程

1. 复用上下文已明确的账号和应用；CLI路径执行 `jiguang-cli auth status --json` 核对会话。会话失效时说明原因并按[分阶段登录](../reference/session.md)处理，复用 flowId 完成；不隐式切换账号。
2. 读取 `jiguang-cli schema "jpush apps list" --json`；通过 `jiguang-cli jpush apps list` 查询。先确认统计的是全部应用还是当前搜索结果。
3. 按 `meta.pagination.hasMore` 翻页；以 appKey 在内存去重，核对总量是否稳定。空页不自行证明遍历完成；未知分页、重复、总量漂移或受阻时报告统计不完整，不发布全账号精确总数。
4. VIP 使用返回的 `vip` 和 `vipExpiresAt`，过期口径为 Asia/Shanghai；保留 `unknown`，不将未知计为非 VIP。分页字段以当前叶 schema 和 `meta.pagination` 为准；筛选只作用于已查询范围，不能把筛选后本页长度当全账号数量。工具选择见 [JPush 工具速查](../reference/jpush-tools.md)。
5. 详情仅对用户明确指定或已唯一匹配的应用调用 `jiguang-cli jpush apps get`。多应用同名时展示名称、平台和安全引用让用户选择，不任选第一项。

platform 为 [] 表示明确未配置平台；null 或字段缺失表示无法确定，不能推断为未配置。无法识别的原值返回 null 并附字段不可用告警，不猜平台。

产品级权限不代表每种消息/平台/iOS环境操作都获准；平台与包名配置不证明SDK集成成功。计数和结果限制见[查询对照表](../reference/query-guide.md)。

## 输出

报告账号范围、搜索条件、查询时间、应用总数、VIP 数、VIP 未知数、已读取页数及完整性。普通数量统计只展示必要的名称、平台、到期时间及安全引用；用户明确要求查看 AppKey，或已授权的后续查询/集成需要时，可以展示对应应用的 AppKey。AppKey 不是 Master Secret；始终不展示 Master Secret、Cookie、token 或授权头，也不为无关统计倾倒标识。

常见问法：“这个账号有多少应用？”“VIP 应用有多少？”“这个应用有哪些平台权限？”

可执行参数示例见[业务场景示例](../reference/scenarios.md)。

## 查询未完成时

`apps get` 的总时限为30秒，单次HTTP请求上限10秒。`REMOTE_TIMEOUT` 表示超时：`error.timeoutScope` 为 `total` 时总时限耗尽，为 `request` 时单请求超时；`REMOTE_CANCELLED` 表示取消。超时不能推断登录失效、应用不可见或厂商关闭；401、403及429分别按认证、权限和限流处理，429遵守返回的等待时间，不立即循环重试。

成功时读取 `meta.queryDiagnostics`，失败时读取 `error.queryDiagnostics`。阶段包括会话准备、应用可见性、基本信息、鸿蒙配置、厂商通道，提供耗时、Core读取尝试/重试次数及最后可见HTTP状态；宿主令牌刷新额外HTTP请求不计入这些次数，其耗时包含在所在业务阶段。诊断不包含凭据、路径、请求头、响应正文或厂商密钥。只解释当前调用的阶段证据；没有当时诊断时，不将历史 `REMOTE_CANCELLED` 断言为某个接口超时。
