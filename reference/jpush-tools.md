# JPush 工具速查

由 Core 的公开命令注册表生成，运行 `npm run skills:sync` 更新。这里只列可调用工具，不包含官网 HTTP 接口或原始响应字段。

## 调用前

- CLI 使用 `jiguang-cli schema "<命令路径>" --json` 获取当前完整参数和结果契约，使用 `jiguang-cli <命令路径> --help` 查看实际 CLI 参数。
- 下表使用 schema 中的字段名；CLI 参数拼写以 --help 为准。嵌套对象、条件必填、跨字段校验及完整结果以当前工具契约和业务工作流为准。
- 官网账号查询需要有效登录及应用权限；本地诊断和公开文档检索不因本表列出远程能力而要求登录。
- write 表示可能改变状态，不代表已获得授权；工程修改、构建和推送仍按对应工作流确认。Skill 不自行拼接官网 URL、Cookie 或授权头。

## 可用工具

| CLI 命令路径 | 契约必填字段 | 位置 / effect |
| --- | --- | --- |
| `jpush push send` | `app, rid / confirm=true: previewId, confirm` | remote / write |
| `jpush push receipt` | `previewId` | local / read |
| `jpush docs read` | `url` | remote / read |
| `jpush docs search` | `query` | remote / read |
| `jpush knowledge search` | `无` | remote / read |
| `jpush knowledge status` | `无` | local / read |
| `jpush knowledge update` | `无` | remote / write |
| `jpush knowledge rollback` | `无` | local / write |
| `jpush updates probe` | `target, request（分支条件见 schema）` | remote / read |
| `jpush updates check` | `无` | remote / write |
| `jpush project detect` | `projectPath` | local / read |
| `jpush doctor` | `mode="project": mode, projectPath / mode="logs": mode, logPath` | local / read |
| `jpush integration plan` | `projectPath, options` | local / read |
| `jpush integration apply` | `projectPath, plan, approvePlan` | local / write |
| `jpush integration rollback` | `projectPath, receipt` | local / write |
| `jpush integration verify` | `projectPath, platform, level` | local / write |
| `jpush messages lifecycle` | `app, message, rid` | remote / read |
| `jpush apps list` | `无` | remote / read |
| `jpush apps get` | `app` | remote / read |
| `jpush stats get` | `app, message` | remote / read |
| `jpush overview loss` | `app` | remote / read |
| `jpush reports push` | `app` | remote / read |
| `jpush reports users` | `app` | remote / read |
| `jpush reports api-calls` | `app` | remote / read |

## 使用结果

- 读取 data、warnings、error 和 meta；不能把失败、未知或缺失当作零。
- 分页以 meta.pagination 为准；只查一页不能声称全账号完整。聚合结果保留完整性、覆盖率和时间口径。
- 常用问题与组合查询见 [查询对照表](query-guide.md)；完整字段语义读取当前输出 schema。
- 具体场景、批准步骤及统计解释读取相应业务工作流；不要改用原始官网字段覆盖工具返回值。
