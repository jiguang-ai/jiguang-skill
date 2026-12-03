# JPush SDK 集成

## 适用场景

用于接入、初始化、配置、升级或验证 JPush SDK。只问错误原因或已有日志时转到诊断 Skill。

## 必要输入

确认工程路径、目标平台和用户期望的集成范围。平台识别与支持范围读取[平台矩阵](#集成平台矩阵)。

## 执行流程

1. 用 `jiguang-cli jpush project detect` 或 `jiguang-cli jpush project detect --project <path> --json` 识别平台、依赖和现有集成。
2. 用 `jiguang-cli schema "jpush integration plan" --json` 读取当前契约，再生成计划。
3. 展示 `planHash`、变更文件、人工动作和验证限制。
4. apply 前取得用户对精确计划的批准。
5. 保存 apply 回执。构建需要单独授权；CLI 使用 `--allow-build`。
6. Android构建优先最近工程根的Gradle Wrapper，默认允许解析依赖；仅用户明确要求离线时使用CLI `--offline`。鸿蒙当前仅支持静态验证，暂不支持构建验证，不因本机存在hvigorw而承诺可执行。
7. 使用 verify 验证静态结果；依赖声明存在不代表运行时集成成功。

## 结果与边界

保留 `confirmed/candidate/unknown/manual-required`。rollback 只使用原 apply 回执，不覆盖随后人工编辑。不得自行修改控制台、发送推送、扩大目录权限或运行未批准的工程脚本。

### 验证结果解释

- `completed`：本次静态或构建检查范围内通过；不能据此声称设备已注册或消息已送达，`sdkRuntime` 仍为 `unverified`。
- `unverified`：证据不足、源码解析受限或待人工核验；列出对应 finding、缺少的证据及后续核验方法，不归因为工程错误，不为迎合解析器改写正确配置。
- `blocked`：明确配置错误或构建无法完成；指出位置、原因和修复建议。构建受环境、授权或取消阻断时，应说明真实原因，不能归因于 SDK 配置。
- INFO 不单独阻断。WARN 不统一解释为集成失败；保留核验提示。APK/合并 Manifest 的检查可补充配置证据，但仍需单独验证设备注册和收消息。

## 集成平台矩阵

| 平台 | 主要工程证据 | 集成验证边界 |
| --- | --- | --- |
| Android | Gradle、Manifest、初始化调用、厂商通道配置 | 静态检查不能证明设备注册和通知到达 |
| iOS | Podfile/Package、Info.plist、AppDelegate/Scene 生命周期 | 静态检查不能证明 APNs 权限和生产证书有效 |
| HarmonyOS | oh-package、module 配置、初始化调用 | 静态检查不能证明目标设备和系统通道行为 |
| Flutter/RN/Uniapp/Cordova | 跨端依赖及 Android/iOS/Harmony 宿主工程 | 必须同时检查桥接层与宿主原生配置 |

以 CLI 当前 schema 和产品包返回的 capability 为准；未登记平台保持 `unsupported` 或 `unknown`。
