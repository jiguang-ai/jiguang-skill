import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { Buffer } from "node:buffer";
import { randomUUID, createHash } from "node:crypto";
import {
  constants,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  openSync,
  closeSync,
  fstatSync,
  statfsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  renameSync,
  unlinkSync,
  realpathSync,
} from "node:fs";
import path from "node:path";
const fail = (code) => {
  throw Error(code);
};
export const present = (filename) => {
  try {
    lstatSync(filename);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
};

// Linux 保留待父进程回收的 PID，kill(pid, 0) 对这种已停止执行的进程仍成功。
export function updateOwnerExited(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); }
  catch (error) { return error.code === "ESRCH"; }
  if (process.platform !== "linux") return false;
  const filename = "/proc/" + pid + "/stat";
  function zombieStart() {
    const row = readFileSync(filename, "utf8");
    // comm 可以包含空格、右括号和换行，第 3 字段从最后一个右括号之后开始。
    const end = row.lastIndexOf(") ");
    if (!row.startsWith(pid + " (") || end < 0) return;
    const fields = row.slice(end + 2).trim().split(/\s+/u);
    if (fields[0] === "Z" && /^\d+$/u.test(fields[19])) return fields[19];
  }
  try {
    const start = zombieStart();
    if (!start) return false;
    const status = "/proc/self/status";
    const proc = lstatSync("/proc");
    if (!proc.isDirectory() || statfsSync("/proc").type !== 0x9fa0 ||
        lstatSync(filename).dev !== proc.dev || lstatSync(status).dev !== proc.dev) return false;
    const ids = /^NSpid:[ \t]*(.*)$/mu.exec(readFileSync(status, "utf8"))?.[1].trim();
    return ids === String(process.pid) && zombieStart() === start;
  } catch { return false; }
}

// 初始化、升级与显式恢复共用同一物理路径和普通文件校验。
export function plainFile(filename, maximum = 65536) {
  const full = path.resolve(filename);
  if (realpathSync(full) !== full) fail("SETUP_PATH_UNSAFE");
  const before = lstatSync(full);
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.nlink !== 1 ||
    before.size > maximum ||
    (process.platform !== "win32" &&
      ((before.uid !== 0 && before.uid !== process.getuid?.()) ||
        (before.mode & 0o022) !== 0))
  )
    fail("SETUP_FILE_UNSAFE");
  const fd = openSync(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (
      opened.dev !== before.dev ||
      opened.ino !== before.ino ||
      opened.size !== before.size
    )
      fail("SETUP_FILE_CHANGED");
    const bytes = readFileSync(fd),
      after = fstatSync(fd),
      current = lstatSync(full);
    if (
      bytes.length !== opened.size ||
      after.size !== opened.size ||
      after.mtimeMs !== opened.mtimeMs ||
      after.ctimeMs !== opened.ctimeMs ||
      current.dev !== opened.dev ||
      current.ino !== opened.ino ||
      current.isSymbolicLink()
    )
      fail("SETUP_FILE_CHANGED");
    return bytes;
  } finally {
    closeSync(fd);
  }
}

export function physicalDirectory(
  directory,
  create = false,
  privateMode = false,
) {
  const target = path.resolve(directory),
    parsed = path.parse(target);
  let current = parsed.root;
  for (const part of target
    .slice(parsed.root.length)
    .split(path.sep)
    .filter(Boolean)) {
    current = path.join(current, part);
    if (!present(current)) {
      if (!create) return false;
      try { mkdirSync(current, { mode: 0o700 }); }
      catch (error) { if (error.code !== "EEXIST") throw error; }
    }
    const stat = lstatSync(current);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      realpathSync(current) !== current
    )
      fail("SETUP_PATH_UNSAFE");
    const rejectPermission = () => {
      throw Object.assign(Error("SETUP_PERMISSION_INVALID"), {
        permission: { path: current, mode: (stat.mode & 0o7777).toString(8).padStart(4, "0") },
      });
    };
    if (
      process.platform !== "win32" &&
      ((stat.uid !== 0 && stat.uid !== process.getuid?.()) ||
        ((stat.mode & 0o022) !== 0 &&
          !(stat.uid === 0 && (stat.mode & 0o1000) !== 0)))
    )
      rejectPermission();
    if (
      current === target &&
      process.platform !== "win32" &&
      ((stat.uid !== 0 && stat.uid !== process.getuid?.()) ||
        (stat.mode & 0o022) !== 0 ||
        (privateMode &&
          (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)))
    )
      rejectPermission();
  }
  return true;
}

export const officialNodeVersion = "v26.15.1";
const nodeDistribution = "node-" + officialNodeVersion + "-darwin-arm64";
export const nodeArchiveDigest = "6c0bb15defe2f5ce840456c1fbb47a9e53a5783ae6a6da0014b73bb81f0d2d20";
const nodeArchiveLimit = 40 * 1024 * 1024;

export function trustedNodeExecutable(executable) {
  const file = lstatSync(executable);
  if (!physicalDirectory(path.dirname(executable)) || !file.isFile() ||
      file.nlink !== 1 || realpathSync(executable) !== executable || (file.mode & 0o022) !== 0 ||
      (file.uid !== 0 && file.uid !== process.getuid?.())) fail("SETUP_NODE_UNTRUSTED");
  return executable;
}

const nodeHome = home => path.join(home, ".jiguang-cli", "data", "skill-node");
const officialNode = home => path.join(nodeHome(home), nodeDistribution, "bin", "node");
export const runtimeNodeVersion = (home, executable) =>
  executable === officialNode(home) ? officialNodeVersion : process.version;

export function cachedRuntimeNode(home) {
  if (process.platform !== "darwin" || process.arch !== "arm64") return;
  const root = nodeHome(home), release = path.join(root, nodeDistribution);
  if (!present(release)) return;
  if (!physicalDirectory(root, false, true) || !physicalDirectory(release)) fail("SETUP_NODE_UNTRUSTED");
  const node = trustedNodeExecutable(officialNode(home));
  if (!plainFile(path.join(release, ".jiguang-node-provenance"), 256).equals(nodeProof(node)))
    fail("SETUP_NODE_UNTRUSTED");
  return node;
}

function nodeProof(node) {
  const stat = lstatSync(node, { bigint: true });
  return Buffer.from([nodeArchiveDigest, stat.dev, stat.ino, stat.size, stat.ctimeNs].join("\n") + "\n");
}

/** 只有已获授权的全局双包引导可以调用。结果在私有根内单次原子就位。 */
export async function prepareRuntimeNode(home) {
  const current = cachedRuntimeNode(home);
  if (current) return current;
  if (process.platform !== "darwin" || process.arch !== "arm64") fail("SETUP_NODE_UNSUPPORTED");
  if (process.env.npm_config_offline === "true") fail("SETUP_NODE_DOWNLOAD_OFFLINE");
  const root = nodeHome(home);
  physicalDirectory(root, true, true);
  const identity = lstatSync(root);
  const staging = mkdtempSync(path.join(root, ".staging-"));
  const stageIdentity = lstatSync(staging);
  const destination = path.join(root, nodeDistribution);
  try {
    const archive = path.join(staging, nodeDistribution + ".tar.xz");
    let response;
    try {
      response = await globalThis.fetch("https://nodejs.org/dist/" + officialNodeVersion + "/" + nodeDistribution + ".tar.xz", {
        redirect: "error", signal: globalThis.AbortSignal.timeout(90000),
      });
    } catch { fail("SETUP_NODE_DOWNLOAD_UNAVAILABLE"); }
    if (!response.ok || response.redirected || !response.body || Number(response.headers.get("content-length")) > nodeArchiveLimit) {
      await response.body?.cancel().catch(() => undefined);
      fail("SETUP_NODE_DOWNLOAD_UNAVAILABLE");
    }
    const hash = createHash("sha256");
    const handle = openSync(archive, "wx", 0o600);
    let size = 0;
    try {
      for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > nodeArchiveLimit) fail("SETUP_NODE_DOWNLOAD_INVALID");
        hash.update(chunk);
        writeFileSync(handle, chunk);
      }
    } catch (error) {
      if (error.message === "SETUP_NODE_DOWNLOAD_INVALID") throw error;
      fail("SETUP_NODE_DOWNLOAD_UNAVAILABLE");
    } finally { closeSync(handle); }
    if (!size || hash.digest("hex") !== nodeArchiveDigest) fail("SETUP_NODE_DOWNLOAD_INVALID");

    const unpacked = spawnSync("/usr/bin/tar", ["-xJf", archive, "-C", staging], {
      env: { PATH: "/usr/bin:/bin" }, stdio: "ignore", timeout: 30000,
    });
    if (unpacked.status !== 0) fail("SETUP_NODE_EXTRACTION_FAILED");
    const extracted = path.join(staging, nodeDistribution);
    const node = trustedNodeExecutable(path.join(extracted, "bin", "node"));
    const version = spawnSync(node, ["--version"], { env: { PATH: "/usr/bin:/bin" }, encoding: "utf8", timeout: 10000 });
    if (version.status !== 0 || version.stdout.trim() !== officialNodeVersion) fail("SETUP_NODE_EXTRACTION_FAILED");
    writeFileSync(path.join(extracted, ".jiguang-node-provenance"), nodeProof(node), { mode: 0o600, flag: "wx" });
    const beforeCommit = lstatSync(root);
    if (beforeCommit.dev !== identity.dev || beforeCommit.ino !== identity.ino || !physicalDirectory(root, false, true))
      fail("SETUP_PATH_CHANGED");
    try { renameSync(extracted, destination); }
    catch (error) {
      // 其它安装已原子提交同一制品。仅可复用通过既有信任检查的结果。
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code) || !cachedRuntimeNode(home)) throw error;
    }
    return cachedRuntimeNode(home);
  } finally {
    const parent = lstatSync(root, { throwIfNoEntry: false });
    const stage = lstatSync(staging, { throwIfNoEntry: false });
    if (parent?.dev === identity.dev && parent.ino === identity.ino &&
        stage?.dev === stageIdentity.dev && stage.ino === stageIdentity.ino)
      rmSync(staging, { recursive: true, force: true });
  }
}

// CLI 与独立 Skill 使用相同的用户策略。只有文件确实不存在才使用默认值。
export function patchEligible(current, target, channel) {
  const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;
  const from = stable.exec(current), to = stable.exec(target);
  return channel === "latest" && Boolean(from && to && from[1] === to[1] &&
    from[2] === to[2] && BigInt(to[3]) > BigInt(from[3]));
}

export function updateHint(reason) {
  switch (reason) {
    case "SETUP_UPGRADE_LOCAL_CHANGES":
    case "UPGRADE_LOCAL_CHANGES": return "检测到本地修改。请备份修改并恢复原安装渠道的文件，核对后执行 auto-update enable。";
    case "UPGRADE_INTERRUPTED": return "上次安装中断。请核对各包版本和恢复记录，完成恢复后执行 auto-update enable。";
    case "SETUP_UPGRADE_SOURCE_CHANGED":
    case "SETUP_UPGRADE_PLAN_CHANGED":
    case "UPGRADE_INSTALLATION_CHANGED": return "安装目录或来源已变化。请核对安装位置和版本，再执行 auto-update enable。";
    case "SETUP_UPGRADE_CHECK_FAILED":
    case "UPGRADE_DOWNLOAD_UNAVAILABLE":
    case "SETUP_DOWNLOAD_UNAVAILABLE":
    case "UPGRADE_SOURCE_UNAVAILABLE": return "请检查网络和更新源，稍后重试。";
    case "UPGRADE_LEGACY_EMPTY_LOCK": return "旧版更新锁缺少记录。请核对安装状态，确认原操作结束后执行 auto-update enable 和 auto-update run。";
    case "UPGRADE_BACKGROUND_GLOBAL_UNSUPPORTED": return "请使用 jiguang-cli upgrade --dry-run 检查原 npm 安装，再通过 upgrade 应用。";
    case "UPGRADE_TRANSACTION_OWNER_UNKNOWN": return "原 npm 安装事务锁缺少持有者记录。请由安装管理员核对运行进程、安装版本和该事务，再处理遗留锁。";
    case "SETUP_UPGRADE_GLOBAL_TIMEOUT": return "全局 CLI 升级进程等待超时。请先用物理 CLI 查 auto-update status，并核对各组件版本。";
    case "UPGRADE_LOCK_OWNER_UNKNOWN": return "无法确认更新锁归属。请核对安装目录和正在运行的更新进程。";
  }
}

export function autoUpdateControl(home, installation, history, executable = process.execPath) {
  const root = path.join(home, ".jiguang-cli", "state", "auto-update");
  const key = createHash("sha256").update(installation).digest("hex");
  const policyFile = path.join(root, "policy.json");
  const resultFile = path.join(root, key + ".json");
  const lockFile = path.join(root, key + ".lock");
  function read(file) {
    if (!physicalDirectory(root, false, true) || !present(file)) return undefined;
    return JSON.parse(plainFile(file, 65536).toString("utf8"));
  }
  function write(file, data) {
    physicalDirectory(root, true, true);
    const tmp = path.join(root, randomUUID());
    writeFileSync(tmp, JSON.stringify(data), { flag: "wx", mode: 0o600 });
    try { renameSync(tmp, file); } finally { if (present(tmp)) unlinkSync(tmp); }
  }
  function policy() {
    const value = read(policyFile);
    if (value === undefined) return { enabled: true, revision: "default" };
    if (typeof value?.enabled !== "boolean" || typeof value.revision !== "string") fail("SETUP_AUTO_UPDATE_POLICY_INVALID");
    return value;
  }
  // 先准备非空目录，再以 rename 发布。其他进程只会看到完整的 owner。
  function publish(file, owner) {
    if (present(file)) return false;
    const staged = mkdtempSync(path.join(root, ".lock-"));
    try {
      writeFileSync(path.join(staged, "owner.json"), JSON.stringify(owner), {flag:"wx",mode:0o600});
      try { renameSync(staged, file); } catch (error) {
        if (["EEXIST","ENOTEMPTY","ENOTDIR","EISDIR"].includes(error.code)) return false;
        if (["EPERM","EACCES"].includes(error.code) && present(file)) return false;
        throw error;
      }
      return true;
    } finally { rmSync(staged,{recursive:true,force:true}); }
  }
  function snapshot(file) {
    let stat;
    try { stat = lstatSync(file,{bigint:true}); }
    catch (error) { if (error.code === "ENOENT") return; throw error; }
    const result = {dev:stat.dev,ino:stat.ino,ctime:stat.ctimeNs};
    try {
      const bytes = plainFile(stat.isDirectory() ? path.join(file,"owner.json") : file,1024);
      if (stat.isFile() && bytes.length === 0) return {...result,empty:true};
      const value = JSON.parse(bytes);
      if (Number.isSafeInteger(value?.pid) && value.pid > 0 && typeof value.nonce === "string" && /^[a-zA-Z0-9-]{1,64}$/u.test(value.nonce))
        return {...result,owner:{pid:value.pid,at:value.at,nonce:value.nonce},directory:stat.isDirectory()};
    } catch { /* 不从未知文件推断进程已退出。 */ }
    // writer 可能在 lstat 后、读取 owner 之前正常退出。
    try {
      const current=lstatSync(file,{bigint:true});
      if(current.dev!==stat.dev || current.ino!==stat.ino)return {changed:true};
    } catch(error){if(error.code==="ENOENT")return;throw error;}
    return result;
  }
  function dead(owner) {
    return updateOwnerExited(owner?.pid);
  }
  function status() {
    const current = snapshot(lockFile);
    const config=policy();
    const last = read(resultFile) ?? history?.(config.revision);
    const hint = last?.requestFailure?.stage==="local-version-check" ? last.hint : updateHint(last?.reason);
    const lockReason = current?.empty ? "UPGRADE_LEGACY_EMPTY_LOCK" : "UPGRADE_LOCK_OWNER_UNKNOWN";
    return { ...config,lastRun:last ? {...last,...(hint ? {hint} : {})} : null,pending:Boolean(current),
      ...(current ? {lockFile,owner:current.owner ?? null,...(!current.owner ? {lockReason,lockHint:updateHint(lockReason)} : {})} : {}) };
  }
  function set(enabled) {
    write(policyFile, { enabled, revision: randomUUID() });
    return status();
  }
  function release(file, token) {
    if (snapshot(file)?.owner?.nonce !== token) return;
    // 先移走整个非空目录，避免清理 owner 时另一个进程把空目录当成可替换目标。
    const retired = path.join(root, ".done-" + path.basename(file) + "-" + token);
    renameSync(file,retired);
    rmSync(retired,{recursive:true,force:true});
  }
  function recoverable(lock) {
    if (lock?.owner) return dead(lock.owner);
    // 旧版在写 owner 之前仍可能活着。策略在空锁创建后被显式重设，
    // 才能保证老进程拿到的 revision 已失效；仅按文件年龄无法证明这一点。
    return lock?.empty && present(policyFile) && lstatSync(policyFile,{bigint:true}).mtimeNs > lock.ctime;
  }
  function claim(revision, interruptedOwner) {
    physicalDirectory(root,true,true);
    const token = {pid:process.pid,at:Date.now(),nonce:randomUUID()};
    if (interruptedOwner || !publish(lockFile,token)) {
      const old = snapshot(lockFile);
      if (interruptedOwner && (old?.owner?.nonce !== interruptedOwner.nonce || old.owner.pid !== interruptedOwner.pid)) return;
      if (!recoverable(old)) return;
      const guard = lockFile + ".recover";
      if (!publish(guard,token)) {
        const previous = snapshot(guard);
        if (!previous?.directory || !dead(previous.owner)) return;
        // 非空墓碑仅留给恢复者自己也崩溃的情况；其唯一名称阻止过期观察者移走后来者。
        try { renameSync(guard,guard+".interrupted-"+previous.owner.nonce); }
        catch (error) { if (["ENOENT","EEXIST","ENOTEMPTY","EPERM","EACCES"].includes(error.code)) return; throw error; }
        if (!publish(guard,token)) return;
      }
      try {
        const current = snapshot(lockFile);
        if (!current || current.dev !== old.dev || current.ino !== old.ino ||
            current.owner?.nonce !== old.owner?.nonce || !recoverable(current)) return;
        const last = read(resultFile);
        if (interruptedOwner && (last?.state !== "applying" || last.nonce !== interruptedOwner.nonce)) return;
        if (last?.state === "applying" && (!current.owner || last.nonce === current.owner.nonce))
          write(resultFile,{...last,revision,state:"paused",reason:"UPGRADE_INTERRUPTED",recovery:"inspect-installation-before-enable"});
        const retired = lockFile + ".retired-" + token.nonce;
        renameSync(lockFile,retired);
        rmSync(retired,{recursive:true,force:true});
        if (!publish(lockFile,token)) return;
      } finally { release(guard,token.nonce); }
    }
    const active = () => {
      const current = policy();
      return current.enabled && current.revision === revision && snapshot(lockFile)?.owner?.nonce === token.nonce;
    };
    function applying(details) {
      if (!active()) fail("SETUP_UPGRADE_PLAN_CHANGED");
      write(resultFile,{state:"applying",revision,nonce:token.nonce,at:Date.now(),...details});
    }
    return {active,close:() => release(lockFile,token.nonce),applying};
  }
  const switching = path.join(root,key + ".switch");
  const readers = path.join(root,key + ".readers");
  function useToken() { return {pid:process.pid,at:Date.now(),nonce:randomUUID()}; }
  function retireDeadWriter(writer) {
    if(!writer?.owner||!dead(writer.owner))return false;
    // Keeping the nonempty retired directory prevents a delayed observer replacing a later writer.
    try{renameSync(switching,switching+".interrupted-"+writer.owner.nonce);}
    catch(error){
      if(!["ENOENT","EEXIST","ENOTEMPTY","EPERM","EACCES"].includes(error.code))throw error;
      if(snapshot(switching)?.owner?.nonce===writer.owner.nonce)fail("SETUP_UPGRADE_RECOVERY_REQUIRED");
    }
    return true;
  }
  function finishInterruptedUpdate(pid) {
    if (!Number.isSafeInteger(pid) || pid <= 0) return;
    const writer = snapshot(switching);
    if (writer?.owner?.pid === pid) retireDeadWriter(writer);
    const worker = snapshot(lockFile)?.owner;
    if (worker?.pid === pid) claim(policy().revision, worker)?.close();
  }
  // 只转换获取读者锁时的系统权限错误，保留不安全路径或升级竞争的原诊断。
  function businessStateAccess(operation) {
    try { return operation(); }
    catch (error) {
      if (!["EACCES","EPERM","EROFS"].includes(error.code)) throw error;
      throw Object.assign(new Error("SETUP_STATE_NOT_WRITABLE"), {requiredDirectory:"~/.jiguang-cli/state/auto-update"});
    }
  }
  async function enterBusiness({immutable=false}={}) {
    businessStateAccess(() => physicalDirectory(readers,true,true));
    const owner = useToken();
    const file = path.join(readers,owner.nonce);
    for (;;) {
      if (!businessStateAccess(() => publish(file,owner))) fail("SETUP_UPGRADE_BUSY");
      const writer = snapshot(switching);
      if (!writer) return () => release(file,owner.nonce);
      release(file,owner.nonce);
      if (writer.changed) continue;
      if (!writer.owner) fail("SETUP_UPGRADE_RECOVERY_REQUIRED");
      if (retireDeadWriter(writer)) continue;
      // Existing and incoming executable generations remain pinned until the process exits.
      if(immutable)return ()=>{};
      await delay(20);
    }
  }
  function beginSwitch() {
    physicalDirectory(readers,true,true);
    const owner = useToken();
    if (!publish(switching,owner)) {
      if(!retireDeadWriter(snapshot(switching)) || !publish(switching,owner))return;
    }
    const close = () => release(switching,owner.nonce);
    try {
      for (const name of readdirSync(readers)) {
        // publish/release temporarily use distinct directories. Conservatively defer this attempt.
        const file = path.join(readers,name);
        const reader = snapshot(file);
        if (!reader) continue;
        if (reader.directory && reader.owner?.nonce===name && dead(reader.owner)) release(file,name);
        else if(reader.directory && name===reader.owner?.nonce+".done-"+reader.owner?.nonce && dead(reader.owner))release(file,reader.owner.nonce);
        else { close(); return; }
      }
      return close;
    } catch (error) { close(); throw error; }
  }
  function schedule(entry, args, environment) {
    if (environment.JIGUANG_NO_UPDATE_CHECK === "1") return;
    const current = status(), last=current.lastRun;
    if (!current.enabled || current.pending && !recoverable(snapshot(lockFile))) return;
    if (last?.revision===current.revision) {
      if (last.state==="paused" || last.state==="retry-later" && Date.now()<last.retryAt) return;
      if (["up-to-date","up_to_date","local_newer","manual-required","needs-channel-update"].includes(last.state) &&
          Date.now()>=last.at && Date.now()-last.at<86400000) return;
    }
    const child=spawn(executable,[entry,...args,current.revision],{
      detached:true,windowsHide:true,stdio:"ignore",shell:false,env:environment
    });
    child.once("error",()=>{});child.unref();
  }
  return {status,set,claim,enterBusiness,beginSwitch,finishInterruptedUpdate,schedule,record:result=>write(resultFile,result)};
}


// 发布时按 npm 实际文件集合生成摘要。安装目录新增、丢失或修改文件时暂停。
export function temporaryNpmDownload(output) {
  if(typeof output!=="string"||output.length>65536)return false;
  try {
    const code=JSON.parse(output)?.error?.code;
    return ["EAI_AGAIN","ETIMEDOUT","ESOCKETTIMEDOUT","ECONNRESET","ECONNREFUSED","ENETUNREACH","EHOSTUNREACH","E429","E502","E503","E504"].includes(code);
  } catch{return false;}
}

export function verifyReleasePackage(directory) {
  const hash = bytes => createHash("sha256").update(bytes).digest("hex");
  const manifest = JSON.parse(plainFile(path.join(directory,"package.json")).toString("utf8"));
  const expected = manifest.jiguangUpdateDigest;
  delete manifest.jiguangUpdateDigest;
  if (!/^[0-9a-f]{64}$/u.test(expected ?? "")) fail("SETUP_UPGRADE_LOCAL_CHANGES");
  const inventory = [];
  let total = 0;
  function visit(root) {
    for (const entry of readdirSync(root,{withFileTypes:true})) {
      if (root === directory && entry.name === "node_modules") continue;
      const file = path.join(root,entry.name);
      if (entry.isDirectory()) { visit(file); continue; }
      if (!entry.isFile() || inventory.length >= 8192) fail("SETUP_UPGRADE_LOCAL_CHANGES");
      const name = path.relative(directory,file).split(path.sep).join("/");
      const bytes = name === "package.json" ? Buffer.from(JSON.stringify(manifest)) : plainFile(file,32*1024*1024);
      total += bytes.length;
      if (total > 128*1024*1024) fail("SETUP_UPGRADE_LOCAL_CHANGES");
      inventory.push([name,hash(bytes)]);
    }
  }
  if (!physicalDirectory(directory)) fail("SETUP_UPGRADE_LOCAL_CHANGES");
  visit(directory);
  if (hash(JSON.stringify(inventory.sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0))) !== expected)
    fail("SETUP_UPGRADE_LOCAL_CHANGES");
}
