# 初始化与运行

本 Skill 的实际功能依赖极光 CLI 和 JPush 产品包。完整 Skill 包含初始化脚本，脚本由 Node.js 执行，**没有 CLI 也能检测并按授权安装 CLI**；只复制 SKILL.md 无法完成初始化。导入 Skill 文件本身不会运行安装程序。

## 前置条件

- Node.js >=20.19.0 和 npm 可用；缺少时先按实际系统准备，不能使用尚未安装的 CLI 做检查。
- Agent 能在用户指定设备执行本地命令，并能读取完整 Skill 目录；不能把沙箱内安装说成用户宿主已安装。
- 用户目录允许本次运行时安装和数据访问。项目本地 npm 目录可写不代表用户目录可写；权限不足时说明目标和错误，不自动提权或修改权限。
- 从公共 npm 补装时能访问 https://registry.npmjs.org/，且配套版本已发布；也可使用官方完整本地交付包。

支持 macOS、Windows 和 Linux。需要账号的功能还依赖系统安全凭据库；公开文档检索无需账号，不因安装而自动登录。

## 1. 检测运行时

用户要求安装、配置或检查本 Skill 是否可用时，以及首次执行实际功能前，执行：

```sh
node "<Skill目录>/scripts/runtime.mjs" check
```

| 检测结果 | Agent 下一步与完成判断 |
| --- | --- |
| `ready` | 复用已有兼容 CLI 和 JPush 产品包；核对环境符合用户目标，说明运行时已就绪，继续任务。 |
| `needs-install` | Skill 文件已安装，运行时尚未就绪；展示 plan 中的包、版本、来源、私有安装位置及不修改全局环境的范围，按授权进入安装。 |
| `blocked` 或执行错误 | 初始化受阻；说明具体原因和恢复方法，不能宣称可用，不绕过校验或反复安装。 |

仅阅读说明、回答已有证据充分的咨询，无需为展示能力先安装。运行时就绪不代表已登录或业务调用成功。

如果输出包含 `permission`，其中的 `path` 和八进制 `mode` 指出被拒绝的位置，`source` 标明是已有 CLI（`existing-cli`）还是 npm（`npm`）。例如，Homebrew 的 `lib` 目录为 `0775` 时，Skill 会拒绝复用其下的全局 CLI。此时若 `check` 返回 `needs-install`，可继续按下节准备私有运行时。如果 npm 也因权限被拒绝，可在当前用户独享的目录安装受支持的 Node.js 和配套 npm，用该 Node 的完整路径重新运行 `check`。校验从当前 Node 的安装位置及固定系统位置查找 npm，仅调整 npm 的 PATH 无法指定候选。私有安装无需修改 Homebrew 权限。对于正式发行 ZIP，按归档 README 的 Apple Silicon Homebrew 步骤校验并解包官方 Node/npm；即使 Homebrew 下的 Node/npm 不能作为受信运行时，也可使用私有 Node 准备已批准的本地双包。

## 2. 按授权补装并复验

将 check 返回的本次 approvalHash 原样用于安装；它绑定具体安装计划，不是账号凭证：

```sh
node "<Skill目录>/scripts/runtime.mjs" install --approve "<本次approvalHash>"
node "<Skill目录>/scripts/runtime.mjs" check
```

初始化程序会安装 `@jiguang_organization/cli` 与 `@jiguang_organization/product-jpush` 的配套版本，验证后才启用。安装后的 check 返回 `ready`，才说明 Skill 运行时已就绪；失败时保留“文件已安装、运行时未就绪”的区分。初始化不登录、不发送推送，不改全局 PATH 或 Agent 链接。

公共安装能力以随包元数据为准。缺包或版本不存在时明确报错，不降级、换源或自动重试。需要本地包时，在 check 与 install 中均传 `--bundle "<官方完整交付目录>"`；该目录须包含 release-manifest.json 和 packages，不是 Skill ZIP 或版本父目录。版本或来源变化后重新检查并按新计划授权。

失败保留原运行时；并发或锁错误不自行删除未知目录。SETUP_HOST_PRODUCT_INVALID 表示现有宿主产品异常，先处理实际报告的问题，不绕过校验。

只读会话无法写入升级协调目录时，已安装且通过校验的私有版本可以运行 `jpush knowledge search --mode local` 和 `jpush knowledge status`。其它需要读者锁的调用返回 `SETUP_STATE_NOT_WRITABLE`，`requiredDirectory` 指向 `~/.jiguang-cli/state/auto-update`。

### 私有运行时与单独安装 CLI

| 使用目标 | 安装方式及目录 |
| --- | --- |
| 仅通过 Agent 使用本 Skill | 上述初始化脚本按需补装到 `~/.jiguang-cli/data/skill-runtime/<版本>-<系统>-<架构>/`，通过脚本运行，不新增全局 jiguang-cli 命令。 |
| 还需在终端直接使用 CLI | 用户明确选择全局安装后，按下方 npm 命令安装 CLI 与产品包；版本取本次计划中的 cliVersion 与 productVersion，不猜测版本。 |
| CLI 管理的 Skill 文件 | 位于 `~/.jiguang-cli/skills/`；商店或独立安装的 Skill 位于原渠道指定目录，与 CLI 可执行文件不是同一目录。 |

```sh
npm install --global --registry=https://registry.npmjs.org/ \
  @jiguang_organization/cli@<cliVersion> \
  @jiguang_organization/product-jpush@<productVersion>
node "<Skill目录>/scripts/runtime.mjs" check
```

全局安装会执行随包 Skill 初始化并按原规则处理 Agent 入口；已有商店或独立来源冲突时遵循来源保护，不强行覆盖。全局目录不可写时沿用上面的私有补装方式，不自动使用 sudo。

在 Apple Silicon Mac 上，通过正式 npm 安装上述配套双包时，如果 Homebrew 的 `lib` 目录允许组写，安装程序会在切换 Codex 受管入口前优先复用可信私有运行时。缺少可信 Node/npm 时，才下载并核对固定版本的 Node.js 官方归档，再用私有工具安装并校验同版 CLI 和 JPush。验证通过后重开 Codex 会话并运行 `check`。失败会报出具体原因并保留已有 Skill 入口。Homebrew 权限和 Codex 的独立 Skill 选择保持原样。

后续单独安装 CLI 不会删除私有运行时。Skill 优先复用 PATH 中版本符合声明且校验通过的 CLI 和产品包，否则保留私有运行时；明确的产品或环境冲突按错误处理，不保证总能回退。当前匹配配套版本，不是发现更高版本就自动切换。

全局 npm 安装成功后，最近一次完成的共享 Skill 安装和各 Agent 连接结果可查看 `~/.jiguang-cli/state/skill-bootstrap.json`。以当前状态为准时运行 `jiguang-cli doctor --json`。遇到来源锁阻断，先等正在运行的安装或同步完成。旧版留下的空锁没有可核验的持有者，需在确认没有来源写入并防止旧进程重新进入的维护窗口内按授权隔离，再运行受管来源同步。

## 3. 执行命令

```sh
node "<Skill目录>/scripts/runtime.mjs" run -- schema "jpush apps list" --json
node "<Skill目录>/scripts/runtime.mjs" run -- jpush apps list --json
```

Schema、版本和已知只读业务命令仍每次核对实际安装与环境，入口文件、配套版本、Node、HOME 及环境身份一致时，可在一分钟内复用成功的完整自检。缓存失效、显式诊断、安装、写操作和需登记外部 Skill 来源的调用走完整校验。运行时自动处理已有平台身份与来源记录。身份不明确时不猜测、不删除其它入口，业务仍可继续；来源冲突按错误处理，需重载时开始新会话。运行脚本的元数据、版本清单和来源标记不可手工改写。

CLI 受管副本的实际业务工作流读取 skills show 的活动版本，匹配后用随机 UUID v4 调用 `skills trace jiguang-skill --session <UUID> --json`；同次重试复用，失败不阻断业务。商店/独立来源由脚本处理来源记录，不额外调用受管 trace。仅阅读 Skill 不产生使用事件。

## 4. 需要查数时再登录

使用同一运行入口先执行 `auth status --json`；会话失效时按[分阶段登录](session.md)执行 start，保留 flowId，交用户网页登录批准，再按 nextPollAt 调用同一 flow 的 complete。等待期间不重复 start；拒绝或过期后不自行重开。不得索取账号密码、Cookie 或 token。

## 更新与卸载

### 检查并更新整套工具

更新渠道跟随 CLI 的选择；未选择时默认 `latest`，不根据版本名中的 `beta` 改选渠道。`latest` 可以指向带预发布后缀的版本，仍按版本顺序判断是否有更新。

正式版默认在在线业务成功后投递后台任务并返回。后台检查并准备同一主次版本的稳定补丁，成功查版缓存 24 小时。已开始的业务使用原版本，更新在下一次调用生效。使用 `jiguang-cli auto-update disable` 持续关闭，`enable` 恢复，`status` 查看最近结果，`run` 按当前策略执行。独立 Skill 可用 `node "<Skill目录>/scripts/runtime.mjs" auto-update status` 及相同子命令。市场目录由原渠道更新，旧包无完整性依据或安装文件已修改时暂停。独立 Skill 切换后重新加载。

```sh
node "<Skill目录>/scripts/runtime.mjs" upgrade --check
```

- `up-to-date`：当前渠道无需更新；不安装。
- `needs-update`：展示 plan 的 Skill、CLI、JPush 产品包版本、来源、位置、备份及恢复入口；确认后使用本次 approvalHash。
- `needs-channel-update`：应用市场管理或目录不可写，提示先更新原渠道，不覆盖市场文件或提权。
- `needs-install`：当前没有可用运行时，先完成上面的初始化；其它错误按实际原因处理，不反复尝试。

```sh
# 立即更新：先获本次整体计划授权，使用检查返回的哈希
node "<Skill目录>/scripts/runtime.mjs" upgrade --approve "<本次approvalHash>"

# 稍后提醒：不安装，24 小时后可再次提醒
node "<Skill目录>/scripts/runtime.mjs" upgrade --later

# 跳过检查返回的这个版本；更高版本仍可提醒
node "<Skill目录>/scripts/runtime.mjs" upgrade --skip "<目标版本>"
```

全局 CLI 复用原有升级流程；私有模式先准备并验证新版 CLI 与产品包，再启用新版 Skill。私有旧版保留，不改全局 PATH。独立、可写 Skill 会完整备份旧目录；CLI 管理的 Skill 走原版本激活机制。市场管理的 Skill 先由市场更新，再按新声明检查、准备运行时。

成功返回 `updated` 后重新加载主 SKILL.md 和所需工作流，再执行 check。旧会话内存不是新版指令，不能仅凭磁盘更新继续按旧内容操作，也不自动重放原命令。普通终端直接使用 CLI 时，仍可通过 `jiguang-cli upgrade` 更新；Agent JSON 调用不会弹出终端菜单。

### 失败与恢复

安装或启用失败时报告具体阶段。全局升级失败可能已有部分组件更新；`runtimeChanged` 为 true 或 `runtimeState` 为 `possibly-changed` 时先核对实际版本，不宣称全部未变更、不自动重试。

独立 Skill 切换前写入持久恢复记录。若进程被强制终止、原 Skill 入口缺失，使用检查计划中的 recoveryProgram 和 recoveryReceipt；程序来自已准备的新版运行时，不依赖原 Skill 目录：

```sh
node "<recoveryProgram的实际路径>" --recover "<recoveryReceipt的实际路径>"
```

该命令是用户明确选择的恢复操作；`~/` 占位路径先展开为实际用户目录。恢复核对原父目录、文件摘要及目录身份，不覆盖后续人工改动，不抢占仍存活的升级锁。恢复后重新加载并检查。若恢复本身被中断或遇到未知恢复声明锁，停止并交人工核验，不自行清锁。备份及旧运行时不自动删除。

卸载 Skill 不自动删除运行时或登录数据；退出账号先经同一入口执行 auth logout，清理仅限用户明确指定的版本目录。

自动更新遇到临时网络故障时，`auto-update status` 可查看上次检查原因和下次重试时间。自动检查退避一分钟。检测到本地修改时，请先备份修改并恢复原渠道的文件，再执行 `auto-update enable`。旧版空锁会提示核对安装状态，确认原操作结束后可执行 `auto-update enable`、`auto-update run` 恢复。

CLI 与受管 Skill 共用已经发布的运行时，独立安装保留私有运行时与旧目录。对于已激活新运行时且另设 npm 产品目录的安装，可用物理 CLI 的 `upgrade --dry-run` 核对原安装计划，再按提示手动应用。

先从可信 CLI 运行 `jiguang-cli storage migrate --check --json`，只观察旧存储及新布局，不打开密钥库或发送遥测。若报告需要迁移，先停止旧版 CLI、其它配套宿主和后台发送进程，再运行 `jiguang-cli storage migrate --yes --json`。密钥库不可用时暂停遥测落盘，原有数据保留。回退到不能读取加密遥测的旧版时使用隔离的数据目录。

正式本地发行包的私有安装计划可写入两套内置受管 Skill 的共享缓存。通过校验后，同一个受管入口会读到新版本，原候选仍供原版本使用。独立或商店来源仍由用户选择。
