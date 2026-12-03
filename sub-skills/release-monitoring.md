# 公开版本与文档变化监控

## 适用场景

用于查询 JPush/JCore SDK、插件、Maven、CocoaPods、GitHub 发布和官网文档变化。固定来源与事实级别读取[来源索引](#公开变化来源索引)。

## 使用方式

仅在用户查询最新版本、版本变化、公开文档变化或更新状态时进入本流程。`jiguang-cli jpush updates check --offline --json` 读取当前审核清单。未配置受信更新源时，离线清单的 `unobserved` 不代表没有新版本；不要为普通文档检索调用本命令，也不要在缺少受信配置时反复尝试在线检查。需要核对最新公开版本时，先按 [通用官网查询](jpush-knowledge.md#通用官网查询) 搜索并读取对应平台更新日志；官网公告版本与正式包仓库已发布版本分别说明。已有受信清单作为辅助证据，不阻断官网查询。在线采集、审核、签名、生产 schedule 和通知属于维护流程，不由一次查询隐式触发。

## 判断规则

只把成功采集且通过注册表、提取器和签名校验的记录作为版本证据。正式包仓库是版本事实源，GitHub 工程和文档页面用于 provenance。采集失败、来源不可用、清单过期和没有变化必须分别报告，但只在影响本次版本结论时说明相应限制，不重复附加命令执行流水账。未审核候选不能替换诊断规则或版本兼容记录。

## 公开变化来源索引

| 对象 | 版本事实源 | 辅助来源 |
| --- | --- | --- |
| iOS JPush | CocoaPods Specs `JPush` | `jpush/jpush-sdk` GitHub 工程 |
| iOS JCore | CocoaPods Specs `JCore` | `jpush/jcore-sdk` GitHub 工程 |
| Android JPush | Maven Central `cn.jiguang.sdk:jpush` | GitHub/官网发布说明 |
| Android JCore | Maven Central `cn.jiguang.sdk:jcore` | GitHub/官网发布说明 |
| 插件与文档 | 对应正式包仓库或审核页面 | 工程提交和查询入口 |

维护者配置负责采集、审核、签名、schedule 和通知。查询侧不访问任意 URL，也不把辅助来源提交时间当作正式发布版本。
