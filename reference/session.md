# 环境与登录

## 环境诊断

```sh
jiguang-cli doctor --json
```

这是工具安装与本地可用性检查，与 `jpush doctor` 的工程/日志诊断不同。检查 Node、已安装产品包、Skill、已有 Agent 链接及系统安全库原生模块。支持 macOS、Linux、Windows；未安装可选产品不影响自检通过。不检查 npm 信任、更新配置、登录状态或远程服务，不联网、不读取凭据、不启动浏览器、不自动修复。安装及升级命令自身的执行安全规则不变。

`data.result` 为 `passed` / `degraded` / `failed`，分别退出 0 / 3 / 2。安装完整且本地能力可加载返回 passed；异常时按检查项说明受影响能力和处理方法。安全库模块可加载报告 passed / SECURE_STORE_MODULE_AVAILABLE，实际读写权限在登录时验证，不因尚未登录而降级。自检通过不代表已登录或远程接口可用。

## 本机与跨设备登录

```sh
jiguang-cli auth login
# 普通浏览器自动填码、展示授权说明，用户明确确认后自动完成
jiguang-cli auth login --device
# 远程/容器：不监听本机端口或自动打开浏览器，复制完整网址到日常设备确认
```

本机与跨设备模式共用设备授权轮询，不监听本机端口、不依赖网页回调。本机模式尝试打开日常浏览器，--device仅显示授权网址和短码；已有有效网页登录可复用，必要时仍需登录/MFA。最终以原终端领取并保存授权的结果为准。日常查询按需续期，无需重复login。

## 分阶段设备授权（Agent 推荐）

```sh
jiguang-cli auth login start --json
# 向用户显示已自动填码的 data.url，保留手工短码 data.userCode 和 data.flowId
# 用户在普通浏览器或另一设备上登录、完成必要验证并确认读写授权
jiguang-cli auth login status --flow <flowId> --json
jiguang-cli auth login complete --flow <flowId> --json
jiguang-cli auth status --json
```

`start` 申请最长十分钟的设备流程，尝试打开普通浏览器，返回 `awaiting-login`、`flowId`、固定授权页含预填fragment的 `url`、可公开展示的短验证码 `userCode`、毫秒时间戳 `expiresAt/nextPollAt` 和 `browserOpened`。浏览器打不开时仍可手动打开网址或换设备批准。

等待期间保留同一flowId，不重复start；新的显式start仅替换尚未完成的旧流程，不撤销仍有效的登录会话。新流程批准并成功保存后才切换账号，随后尽力撤销旧授权；新流程取消、拒绝、过期或申请断网时原会话继续可用。显式auth logout会同时清理当前会话和待授权流程。`complete`按nextPollAt尝试一次领取；尚未批准时继续返回awaiting-login。过早调用不会额外轮询，slow_down会增加后续间隔。拒绝、过期或取消结束本次流程，不静默重新登录。

`auth login status --flow`只读本地进度，`completed`不证明远端权限仍有效。`auth status`实际查询一页应用验证权限；业务调用也会验证当前授权。分阶段设备流不留下后台监听；交互终端`auth login`与`--device`共用轮询，两者等待到批准、拒绝或十分钟到期。

过期返回`AUTH_LOGIN_FLOW_EXPIRED`；已完成、被替换或退出后的旧流程返回`AUTH_LOGIN_FLOW_INVALID`；用户拒绝返回`AUTH_ACCESS_DENIED`；恢复超窗返回`AUTH_RECOVERY_EXPIRED`。这些情况均需用户显式决定是否重新登录。

## 凭据与续期

凭据只存系统安全库，不接收密码、Cookie或Token参数。访问凭据最长2小时，刷新凭据最长30天；实际远端调用时，访问期限不足5分钟按需轮换，成功后重算30天，但不能超过批准授权后固定90天的总期限。实际访问和刷新期限均受总期限截断。没有后台续期心跳，本地命令和只读流程进度不续期；刷新凭据过期或总期限到达后需显式重新授权。

一次授权覆盖账号当前和未来有权应用，但凭据只能访问网关声明的21个官网业务接口；其它接口拒绝。单设备通知还须具备当前账号的通知、平台及iOS环境权限，不能通过复制凭据绕过服务端白名单和权限校验。GET只有明确的访问过期才刷新后最多重试一次；403不刷新，推送POST不自动重放。

领取/刷新结果不明时只能在60秒窗口内恢复同一操作，超窗停止并要求重新授权，不用新操作ID反复提交。

## 退出与撤销

`auth logout --json`先禁用本地代际并清理安全库，再尽力撤销对应远端家族。`credentialState:cleared`说明本机已清；`remoteRevocation:confirmed`说明持有有效定位材料且服务端已受理。断网或远端失败返回`logged-out-local`及`REMOTE_REVOCATION_UNCONFIRMED`，不能称远端已撤销，可到官网CLI设备管理补充撤销。清库失败单独报告，不能保留可用凭据等待重试。

服务端受理后立即停止刷新，访问最迟30秒失效。本机退出不清理普通浏览器Cookie；网页普通退出也不撤销独立CLI设备授权。


## 登录页面与终端输出

普通`auth login`成功显示人读文本；自动化始终加`--json`，其stdout仍为标准JSON，进度仅写stderr。interactive login可返回脱敏account与accountStatus，unavailable仅代表展示查询失败，不等同授权失败；expiresAt与refreshExpiresAt为实际期限。

默认本机入口未登录时自动进入官网登录，返回后必须用户明确批准；切换账号复用网页退出，不撤销已有CLI授权。`--device`在手机或另一电脑打开设备确认页，核对短码后继续登录、批准，原终端保持运行自动领取。Linux无桌面显示变量时默认设备模式，仍需原生安全库；不复制Token到终端。网页批准后5秒进入官网首页，最终登录结果以原终端为准。
