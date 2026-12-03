# JPush 工程与日志诊断

## 适用场景

用于工程配置错误、初始化异常、收不到消息、厂商通道问题和离线日志分析。需要实施接入改动时转到集成 Skill。

## 工具

优先 `jiguang-cli jpush project detect` 与 `jiguang-cli jpush doctor`；CLI 对应：

```text
jiguang-cli jpush project detect --project <project-path> --json
jiguang-cli jpush doctor --mode project --project <project-path> --json
jiguang-cli jpush doctor --mode logs --log <log-path> --json
```

## 判断流程

1. 验证输入在本次授权范围内。
2. 先汇总 ERROR，再汇总 WARN 和 INFO。
3. 按 rule ID 查询审核知识，并读取[证据映射](#诊断证据映射)。
4. 区分工程事实、日志事实、版本兼容候选和仍需运行时验证的结论。
5. 输出安全位置、影响、所需补充证据和下一步检查。

输入、解析、资源限制或内部错误时停止推断。诊断不运行被检查工程的 Gradle、npm、应用代码或其它脚本，也不把候选原因表述为已确认根因。

## 诊断证据映射

| 证据 | 可以确认 | 不能确认 |
| --- | --- | --- |
| 依赖与清单 | SDK/插件声明、静态配置 | 依赖已成功解析和运行 |
| 初始化代码 | 存在调用及可见参数形态 | 调用路径必然执行 |
| JCore/JPush 日志 | 对应阶段确实发生或缺失 | 未覆盖时间段的真实行为 |
| 版本兼容记录 | 已审核组合和已知回归 | 未记录组合一定不支持 |
| Android/Harmony SDK errorCode=1005 | 该平台 SDK 报告包名与 AppKey 不匹配，需对照官网应用配置 | iOS、REST 的同号错误含义；不能仅凭数字映射 |
| 厂商失败、通知权限拒绝 | 对应日志证据已观察到 | 极光链路一定失败，或纯自定义消息一定失败 |
| 应用处于前台 | 本次日志观察到前台状态，仅为 INFO | 消息未送达或应用展示行为不正确 |
| 鸿蒙工程级 oh-package | build-profile 明确声明模块关系后可作为该模块依赖证据 | 兄弟模块的依赖可借用；动态版本被根版本覆盖 |
| 官网候选 | 官方公开建议 | 当前工程根因 |

每项 finding 应保留 rule ID、证据位置、影响、所需证据、候选原因和限制。

同一窗口中有效 RID 可以先于 JCore 登录成功出现；不要根据该先后顺序判断注册失败。角标权限建议不等于厂商注册失败；按明确失败证据判断。Receiver/Service 要结合检测出的 JPush SDK 版本和 finding 的实际组件位置解释，不能仅从规则 ID 推断组件类型。

日志缺少某事件只表示输入窗口内未观察到，不能替代故障日志中已存在的错误证据。日志诊断输出固定摘要与安全行号，不返回原始 RID、Token 或日志正文。错误码依据：[Android](https://docs.jiguang.cn/jpush/client/Android/android_code)、[Harmony](https://docs.jiguang.cn/jpush/client/HarmonyOS/hmos_code)；iOS 与 REST 必须查各自文档。

Flutter 的 `frameworks[].plugins` 与原生 `components` 分别表示框架插件声明和原生 SDK 证据。只有空 `android/app` 目录时原生平台保持 unknown，不代表没识别 Flutter；按 HOST-UNVERIFIED 补充真实 Gradle／Manifest。QuickApp 显示 unsupported-yet，不以零错误作为集成通过。日志 `errCode` 与 `errorCode` 使用相同的平台上下文限制。

Android／Harmony 常规 `src/<sourceSet>/java|kotlin|ets` 之后的目录是包命名空间：包名中的 example、test、libraries 不等于示例／测试／库模块。真实 `src/test`、`src/androidTest` 及源码根之前的模块边界仍隔离；初始化证据可见不证明运行时一定执行。
