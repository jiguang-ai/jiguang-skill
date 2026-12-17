import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import {
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  fstatSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import {
  patchEligible, autoUpdateControl, updateHint, verifyReleasePackage, updateOwnerExited,
  plainFile as readRuntimeFile,
  physicalDirectory as runtimeDirectory,
} from "./runtime-files.mjs";

const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const version = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;
const fail = (code) => {
  throw Error(code);
};
const day = 86400000;
const metadataReasons = new Set(["dns-not-found","dns-temporary","connection-refused","connection-reset","network-unreachable","connect-timeout","request-timeout","tls-certificate","tls-handshake","network-unknown","service-unavailable","invalid-json","invalid-encoding","invalid-shape","response-too-large","redirect-rejected","unexpected-status","unexpected-content-type","unexpected-content-encoding"]);
const localProbeReasons = new Set(["process-timeout","process-start-failed","process-exited","invalid-result"]);
function checkFailure(details, time) {
  if(details?.stage==="local-version-check" && localProbeReasons.has(details.reason))
    return {checkedAt:new Date(time).toISOString(),retryAt:time+60_000,requestFailure:{stage:"local-version-check",reason:details.reason}};

  const reason = metadataReasons.has(details?.reason) ? details.reason : "network-unknown";
  return {checkedAt:new Date(time).toISOString(),retryAt:time+60_000,requestFailure:{stage:"upgrade-metadata",reason}};
}

// 打包器和 npm 随包文档都使用 YAML 标量；仅识别 metadata 内唯一的简单版本字段。
function matchesSkillVersion(text, expected) {
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(text)?.[1] ?? "";
  const block = /^metadata:\r?\n((?: {2}[^\r\n]*\r?\n?)*)/mu.exec(header)?.[1] ?? "";
  const entries = [...block.matchAll(/^ {2}version:\s*([^\r\n]+)$/gmu)];
  if (entries.length !== 1) return false;
  const value = entries[0][1].trim();
  return [expected,'"'+expected+'"',"'"+expected+"'"].includes(value);
}

function skillKind(files, expectedVersion) {
  const text = files.get("SKILL.md")?.toString("utf8") ?? "";
  if (
    !/^name: jiguang-skill\s*$/mu.test(text) ||
    !matchesSkillVersion(text,expectedVersion)
  )
    fail("SETUP_UPGRADE_SOURCE_INVALID");
  const distribution = /^ {2}distribution: ["']?([a-z-]+)["']?\s*$/mu.exec(
    text,
  )?.[1];
  const info = files.has("reference/source-info.json")
    ? JSON.parse(files.get("reference/source-info.json").toString("utf8"))
    : undefined;
  if (
    distribution !== "cli-managed" &&
    (info?.schemaVersion !== 1 ||
      info.skill !== "jiguang-skill" ||
      info.distribution !== distribution)
  )
    fail("SETUP_UPGRADE_SOURCE_INVALID");
  const kind =
    distribution === "marketplace"
      ? "marketplace"
      : distribution === "standalone"
        ? "standalone"
        : distribution === "cli-managed"
          ? "managed"
          : "unknown";
  if (kind === "unknown") fail("SETUP_UPGRADE_SOURCE_INVALID");
  return kind;
}

export function readSkillTree(root, { plainFile, physicalDirectory }) {
  if (!physicalDirectory(root)) fail("SETUP_UPGRADE_SOURCE_INVALID");
  const files = new Map();
  let size = 0,
    directories = 0;
  const visit = (directory, relative = "") => {
    if (++directories > 512 || relative.split("/").length > 32)
      fail("SETUP_UPGRADE_SOURCE_INVALID");
    for (const item of readdirSync(directory, { withFileTypes: true }).sort(
      (a, b) => a.name.localeCompare(b.name, "en"),
    )) {
      const name = relative ? relative + "/" + item.name : item.name,
        filename = path.join(directory, item.name);
      if (item.isDirectory()) {
        physicalDirectory(filename);
        visit(filename, name);
      } else if (item.isFile()) {
        const bytes = plainFile(filename, 2 * 1024 * 1024);
        size += bytes.length;
        if (size > 16 * 1024 * 1024 || files.size >= 512)
          fail("SETUP_UPGRADE_SOURCE_INVALID");
        files.set(name, bytes);
      } else fail("SETUP_UPGRADE_SOURCE_INVALID");
    }
  };
  visit(root);
  return files;
}

const fileHashes = (files) =>
    [...files]
      .sort(([a], [b]) => a.localeCompare(b, "en"))
      .map(([name, bytes]) => [
        name,
        createHash("sha256").update(bytes).digest("hex"),
      ]);
const fileDigest = (files) => digest(fileHashes(files));

// 保留入口和父目录，只通过同一文件系统内的 rename 发布单个完整文件。
const sealedEntry = files => files.get("scripts/runtime.mjs")?.toString("utf8").startsWith("// jiguang-standalone-runtime-v1\n");
function copyTree(files, destination, physicalDirectory) {
  for (const [name, bytes] of files) {
    const target = path.join(destination, name);
    physicalDirectory(path.dirname(target), true);
    writeFileSync(target, bytes, { flag: "wx", mode: 0o600 });
  }
}
function publishFiles(root, before, after, physicalDirectory, checkpoint = () => {}) {
  const current = readSkillTree(root,{plainFile:readRuntimeFile,physicalDirectory});
  const names = new Set([...before.keys(), ...after.keys(), ...current.keys()]);
  const same = (a,b) => a === b || Boolean(a && b && a.equals(b));
  // 中断后每一项只允许是登记的旧值或新值；有第三方修改时整批停止。
  for (const name of names) {
    const value=current.get(name);
    if(!same(value,before.get(name)) && !same(value,after.get(name)))fail("SETUP_UPGRADE_RECOVERY_CHANGED");
  }
  const scratch = path.join(path.dirname(root),".jiguang-skill-file-"+randomUUID());
  for (const name of [...names].sort((a,b)=>Number(a==="scripts/runtime.mjs")-Number(b==="scripts/runtime.mjs"))) {
    const value=after.get(name), prior=current.get(name);
    if(same(value,prior))continue;
    const target=path.join(root,name);
    physicalDirectory(path.dirname(target),true);
    let actual;
    try { actual=readRuntimeFile(target,2*1024*1024); } catch(error) { if(error.code!=="ENOENT")throw error; }
    if(!same(actual,prior))fail("SETUP_UPGRADE_RECOVERY_CHANGED");
    if(value) {
      writeFileSync(scratch,value,{mode:0o600,flag:"wx"});
      try {renameSync(scratch,target);} finally {rmSync(scratch,{force:true});}
    } else {rmSync(target);}
    checkpoint("file-published",{root,name});
  }
}
/** 仅协调现有 CLI 版本查询与运行时安装，不增加网络出口或执行下载脚本。 */
export function createSkillUpgrade({
  home,
  metadata,
  skillRoot,
  selected,
  prepare,
  execute,
  environment,
  plainFile,
  physicalDirectory,
  now = Date.now,
  checkpoint = () => {},
  retryLocalCheck, activity, updateControl, activeHost, currentWrapper = () => true,
  writeLockOwner = writeFileSync,
}) {
  skillRoot = path.resolve(skillRoot);
  const stateRoot = path.join(
    home,
    ".jiguang-cli",
    "state",
    "skill-updates",
    digest(skillRoot),
  );
  const stateFile = path.join(stateRoot, "state.json");
  const journal = path.join(stateRoot, "transaction.json");
  const display = (filename) =>
    filename.startsWith(home + path.sep)
      ? "~/" + path.relative(home, filename).split(path.sep).join("/")
      : filename;
  const readJson = (filename, maximum = 16384) =>
    JSON.parse(plainFile(filename, maximum).toString("utf8"));
  const tree = (root) => readSkillTree(root, { plainFile, physicalDirectory });
  function source() {
    const files = tree(skillRoot);
    const kind = skillKind(files,metadata.cliVersion);
    const identity = lstatSync(skillRoot);
    let writable = true;
    try {
      accessSync(skillRoot, constants.W_OK);
      accessSync(path.dirname(skillRoot), constants.W_OK);
    } catch {
      writable = false;
    }
    return {
      kind,
      writable,
      binding: digest({
        root: skillRoot,
        dev: identity.dev,
        ino: identity.ino,
        files: fileDigest(files),
      }),
      files,
    };
  }
  function saved() {
    try {
      const value = readJson(stateFile);
      return value.schemaVersion === 1 &&
        value.currentVersion === metadata.cliVersion
        ? value
        : {};
    } catch {
      return {};
    }
  }
  function save(value) {
    physicalDirectory(stateRoot, true, true);
    const temporary = path.join(stateRoot, ".state-" + randomUUID());
    writeFileSync(
      temporary,
      JSON.stringify({
        ...value,
        schemaVersion: 1,
        currentVersion: metadata.cliVersion,
      }) + "\n",
      { mode: 0o600, flag: "wx" },
    );
    try {
      renameSync(temporary, stateFile);
    } finally {
      try {
        rmSync(temporary);
      } catch {
        /* 不改变检查或升级结果。 */
      }
    }
  }
  function cliResult(found, args, timeout = 15000) {
    const probe = args.length===3 && args[0]==="upgrade" && args[1]==="--check" && args[2]==="--json";
    function localFailure(reason){
      throw Object.assign(Error("SETUP_UPGRADE_CHECK_FAILED"),checkFailure({stage:"local-version-check",reason},now()));
    }
    const result = execute(
      found.entry,
      args,
      { ...environment, JIGUANG_NO_UPDATE_CHECK: "1", ...(probe ? {JIGUANG_SKILL_VERSION_PROBE:"1"} : {}) },
      undefined,
      timeout,
    );
    if(result.errorCode || result.signal) localFailure(result.errorCode==="ETIMEDOUT" ? "process-timeout" : result.signal ? "process-exited" : "process-start-failed");
    let payload;
    try {
      payload = JSON.parse(result.stdout);
    } catch {
      localFailure("invalid-result");
    }
    if (
      result.status !== 0 ||
      payload?.status !== "completed" ||
      payload.command !== "upgrade"
    ) {
      if(!payload?.data?.requestFailure)localFailure(result.status!==0 ? "process-exited" : "invalid-result");
      throw Object.assign(Error("SETUP_UPGRADE_CHECK_FAILED"),checkFailure(payload.data.requestFailure,now()));
    }
    return payload.data;
  }
  function latest(found, automatic, retry, background) {
    const previous = saved(),
      time = now();
    if (
      automatic && !retry &&
      previous.checkedAt <= time &&
      time - previous.checkedAt < (previous.check ? day : 60_000)
    )
      return previous.check;
    let result;
    try {
      result = cliResult(
        found,
        ["upgrade", "--check", "--json"],
        automatic && !retry && !background ? 1200 : process.platform==="win32" ? 45000 : 15000,
      );
    } catch (error) {
      const diagnostic = checkFailure(error.requestFailure,time);
      if (!automatic) throw Object.assign(error,diagnostic);
      save({ ...previous, checkedAt: time, check: null, requestFailure:diagnostic.requestFailure });
      return undefined;
    }
    if (
      !result ||
      !version.test(result.latestVersion ?? "") ||
      result.currentVersion !== metadata.cliVersion ||
      !["latest", "beta"].includes(result.channel) ||
      !["update_available", "up_to_date", "local_newer"].includes(result.status)
    )
      fail("SETUP_UPGRADE_CHECK_FAILED");
    const check = {
      status: result.status,
      latestVersion: result.latestVersion,
      channel: result.channel,
    };
    save({ ...previous, checkedAt: time, check });
    return check;
  }
  function check({ automatic = false, verifiedRuntime, retry, background } = {}) {
    if (!metadata.publicInstallEnabled)
      return { state: "blocked", code: "SETUP_PUBLIC_RUNTIME_UNAVAILABLE" };
    const found = (automatic ? verifiedRuntime : undefined) ?? selected();
    if (!found)
      return {
        state: "needs-install",
        code: "SETUP_NOT_READY",
        next: "check-and-install-runtime-first",
      };
    const update = latest(found, automatic, retry, background);
    if (!update) {
      const previous = saved();
      return {state:"check-unavailable",code:"SETUP_UPGRADE_CHECK_FAILED",...checkFailure(previous.requestFailure,Number.isSafeInteger(previous.checkedAt) ? previous.checkedAt : now())};
    }
    if (update.status !== "update_available")
      return {
        state: "up-to-date",
        currentVersion: metadata.cliVersion,
        ...(update ? { latestVersion: update.latestVersion } : {}),
      };
    if (automatic)
      return {
        state: "update-available",
        currentVersion: metadata.cliVersion,
        ...update,
      };
    const origin = source();
    if (origin.kind === "marketplace" || !origin.writable)
      return {
        state: "needs-channel-update",
        code:
          origin.kind === "marketplace"
            ? "SETUP_MARKETPLACE_UPDATE_REQUIRED"
            : "SETUP_UPGRADE_PERMISSION_REQUIRED",
        ...update,
        next: "update-skill-through-original-channel",
      };
    if (found.buildTarget !== "release")
      return { state: "blocked", code: "SETUP_UPGRADE_DEBUG_MANUAL_REQUIRED" };
    let hostPlan;
    if (found.route === "existing") {
      const preview = cliResult({...found,entry:found.launcher??found.entry}, [
        "upgrade",
        "--version",
        update.latestVersion,
        "--channel",
        update.channel,
        "--dry-run",
        "--json",
      ]);
      if (
        preview?.state !== "planned" ||
        preview.plan?.targetVersion !== update.latestVersion
      )
        fail("SETUP_UPGRADE_CHECK_FAILED");
      hostPlan = {...preview.plan,currentVersion:metadata.cliVersion};
    } else if (
      origin.kind === "managed" &&
      !skillRoot.startsWith(
        path.join(home, ".jiguang-cli", "skills", "jiguang-skill") + path.sep,
      )
    ) {
      return {
        state: "needs-channel-update",
        code: "SETUP_UPGRADE_SOURCE_INVALID",
        next: "update-original-cli-or-skill-channel",
      };
    }
    const plan = {
      schemaVersion: 1,
      action: "upgrade-skill-runtime",
      currentVersion: metadata.cliVersion,
      targetVersion: update.latestVersion,
      channel: update.channel,
      route: found.route,
      source: origin.kind,
      registry: metadata.registry,
      packages: [metadata.cliPackage, "@jiguang_organization/product-jpush"],
      skill: "jiguang-skill",
      skillDirectory: display(skillRoot),
      runtimeDirectory:
        found.route === "private"
          ? `~/.jiguang-cli/data/skill-runtime/${update.latestVersion}-${process.platform}-${process.arch}/`
          : "existing-cli-installation",
      sourceBinding: origin.binding,
      hostBinding: digest({ entry: realpathSync(found.entry), hostPlan }),
      ...(hostPlan ? { hostPlan } : {}),
      backup:
        origin.kind === "standalone"
          ? "sibling-directory-before-activation"
          : "managed-previous-version",
      recoveryReceipt: display(journal),
      recoveryProgram: display(
        path.join(
          found.route === "private"
            ? path.join(
                home,
                ".jiguang-cli/data/skill-runtime",
                `${update.latestVersion}-${process.platform}-${process.arch}`,
                "node_modules",
                metadata.cliPackage,
              )
            : path.dirname(path.dirname(found.entry)),
          "skills/jiguang-skill/scripts/runtime-upgrade.mjs",
        ),
      ),
      login: false,
    };
    return {
      state: "needs-update",
      plan,
      approvalHash: digest(plan),
      skipped: saved().skippedVersion === update.latestVersion,
    };
  }
  function bundleFiles(found, target) {
    const root = path.join(
        path.dirname(path.dirname(found.entry)),
        "skills",
        "jiguang-skill",
      ),
      files = tree(root);
    const info = JSON.parse(
      files.get("reference/runtime-packages.json")?.toString("utf8") ?? "null",
    );
    const text = files.get("SKILL.md")?.toString("utf8") ?? "";
    if (
      info?.cliPackage !== metadata.cliPackage ||
      info.cliVersion !== target ||
      info.productVersion !== target ||
      info.buildTarget !== "release" ||
      !info.publicInstallEnabled ||
      !matchesSkillVersion(text,target) ||
      !files.has("scripts/runtime.mjs") ||
      !files.has("scripts/runtime-upgrade.mjs") ||
      !files.has("scripts/runtime-files.mjs")
    )
      fail("SETUP_UPGRADE_VERIFY_FAILED");
    return files;
  }
  function activateStandalone(files, origin, runtimeFound, lockIdentity, assertActive, claimSwitch) {
    if (source().binding !== origin.binding)
      fail("SETUP_UPGRADE_SOURCE_CHANGED");
    const parent = path.dirname(skillRoot);
    physicalDirectory(parent);
    const staged = path.join(parent, ".jiguang-skill-update-" + randomUUID()),
      backup = path.join(parent, ".jiguang-skill-backup-" + randomUUID());
    mkdirSync(staged, { mode: 0o700 });
    const stagedIdentity = lstatSync(staged),
      parentIdentity = lstatSync(parent);
    let preserveStaged=false;
    try {
      const next = new Map(files);
      const packageRoot = path.dirname(path.dirname(runtimeFound.entry));
      const resources = path.join(packageRoot, "standalone");
      if (physicalDirectory(resources)) {
        const overlay = tree(resources);
        const required = ["SKILL.md","README.md","LICENSE.md","reference/package-info.json","reference/source-info.json"];
        if (overlay.size !== required.length || required.some(name => !overlay.has(name)))
          fail("SETUP_UPGRADE_VERIFY_FAILED");
        for (const [name, bytes] of overlay) next.set(name, bytes);
        const target = JSON.parse(files.get("reference/runtime-packages.json")).cliVersion;
        const info = JSON.parse(overlay.get("reference/package-info.json"));
        if (skillKind(next,target) !== "standalone" ||
            [info.skillVersion,info.cliVersion,info.productVersion].some(version => version !== target))
          fail("SETUP_UPGRADE_VERIFY_FAILED");
        const descriptor = JSON.parse(next.get("reference/source-info.json"));
        const members = [...next].filter(([name]) => name !== "reference/source-info.json");
        if (!descriptor.files || Object.keys(descriptor.files).length !== members.length ||
            members.some(([name, bytes]) => descriptor.files[name] !== createHash("sha256").update(bytes).digest("hex")))
          fail("SETUP_UPGRADE_VERIFY_FAILED");
      } else {
        // 历史最简安装可从内嵌文件重建；完整独立安装必须保留其分发成员。
        if (origin.files.has("README.md") || origin.files.has("reference/package-info.json"))
          fail("SETUP_UPGRADE_VERIFY_FAILED");
        for (const [name, bytes] of origin.files)
          if (
            (name.startsWith("assets/") ||
              name.startsWith("agents/") ||
              name === "LICENSE.md") &&
            !next.has(name)
          )
            next.set(name, bytes);
        next.set(
          "reference/source-info.json",
          origin.files.get("reference/source-info.json"),
        );
        next.set(
          "SKILL.md",
          Buffer.from(
            next
              .get("SKILL.md")
              .toString("utf8")
              .replace(/^ {2}distribution:.*$/mu, '  distribution: "standalone"'),
          ),
        );
        const descriptor = JSON.parse(next.get("reference/source-info.json"));
        descriptor.files = Object.fromEntries([...next].filter(([name]) => name !== "reference/source-info.json")
          .map(([name,bytes]) => [name,createHash("sha256").update(bytes).digest("hex")]));
        next.set("reference/source-info.json",Buffer.from(JSON.stringify(descriptor)));
      }
      copyTree(next,staged,physicalDirectory);
      const stable=sealedEntry(origin.files);
      if(stable && !sealedEntry(next))fail("SETUP_UPGRADE_VERIFY_FAILED");
      const expected = fileDigest(next);
      if (
        fileDigest(tree(staged)) !== expected ||
        source().binding !== origin.binding
      )
        fail("SETUP_UPGRADE_SOURCE_CHANGED");
      const receipt = {
        schemaVersion: 1,
        homeBinding: digest(realpathSync(home)),
        root: skillRoot,
        backup,
        staged,
        parent,
        old: {
          dev: lstatSync(skillRoot).dev,
          ino: lstatSync(skillRoot).ino,
          digest: fileDigest(origin.files),
        },
        next: {
          dev: stagedIdentity.dev,
          ino: stagedIdentity.ino,
          digest: expected,
        },
        parentIdentity: { dev: parentIdentity.dev, ino: parentIdentity.ino },
        lock: {
          dev: lockIdentity.dev,
          ino: lockIdentity.ino,
          pid: process.pid,
        },
      };
      if(claimSwitch&&!claimSwitch())return {state:"pending-switch"};
      if(stable) {
        mkdirSync(backup,{mode:0o700});
        copyTree(origin.files,backup,physicalDirectory);
        if(fileDigest(tree(backup))!==receipt.old.digest)fail("SETUP_UPGRADE_SOURCE_CHANGED");
        const stat=lstatSync(backup);
        receipt.schemaVersion=2;
        receipt.backupIdentity={dev:stat.dev,ino:stat.ino};
      }
      const pending = path.join(stateRoot, ".transaction-" + randomUUID());
      writeFileSync(pending, JSON.stringify(receipt) + "\n", {
        mode: 0o600,
        flag: "wx",
      });
      renameSync(pending, journal);
      checkpoint("before-backup", { root: skillRoot, backup, staged, journal });
      const currentParent = lstatSync(parent),
        currentStage = lstatSync(staged);
      if (
        realpathSync(parent) !== parent ||
        currentParent.dev !== parentIdentity.dev ||
        currentParent.ino !== parentIdentity.ino ||
        currentStage.dev !== stagedIdentity.dev ||
        currentStage.ino !== stagedIdentity.ino ||
        currentStage.isSymbolicLink() ||
        source().binding !== origin.binding
      )
        fail("SETUP_UPGRADE_SOURCE_CHANGED");
      if (assertActive && !assertActive()) {
        rmSync(journal);
        fail("SETUP_UPGRADE_PLAN_CHANGED");
      }
      if(stable) {
        try {
          checkpoint("after-backup",{root:skillRoot,backup,staged,journal});
          publishFiles(skillRoot,origin.files,next,physicalDirectory,checkpoint);
          checkpoint("after-activation",{root:skillRoot,backup,staged,journal});
          if(fileDigest(tree(skillRoot))!==expected)fail("SETUP_UPGRADE_VERIFY_FAILED");
        } catch(error) {
          preserveStaged=true;
          publishFiles(skillRoot,next,origin.files,physicalDirectory);
          preserveStaged=false;
          throw error;
        }
      } else {
      renameSync(skillRoot, backup);
      try {
        checkpoint("after-backup", {
          root: skillRoot,
          backup,
          staged,
          journal,
        });
        renameSync(staged, skillRoot);
        checkpoint("after-activation", {
          root: skillRoot,
          backup,
          staged,
          journal,
        });
        if (fileDigest(tree(skillRoot)) !== expected)
          fail("SETUP_UPGRADE_VERIFY_FAILED");
      } catch (error) {
        if (!lstatSync(backup).isDirectory()) throw error;
        const failed = path.join(
          parent,
          ".jiguang-skill-failed-" + randomUUID(),
        );
        try {
          renameSync(skillRoot, failed);
        } catch (e) {
          if (e.code !== "ENOENT") throw e;
        }
        renameSync(backup, skillRoot);
        throw error;
      }
      }
      return {
        backupDirectory: display(backup),
        recoveryReceipt: display(journal),
        recoveryProgram: display(
          path.join(
            path.dirname(path.dirname(runtimeFound.entry)),
            "skills/jiguang-skill/scripts/runtime-upgrade.mjs",
          ),
        ),
      };
    } finally {
      try {
        const current = lstatSync(staged);
        if (
          !preserveStaged && current.dev === stagedIdentity.dev &&
          current.ino === stagedIdentity.ino &&
          !current.isSymbolicLink()
        )
          rmSync(staged, { recursive: true });
      } catch {
        /* 未知替换或已激活目录不删除。 */
      }
      // 已成功切换的旧目录保留，不能按名称猜测后自动清理。
    }
  }
  function verifyManagedSkill(found) {
    if (skillRoot !== path.join(home,".jiguang-cli","skills","jiguang-skill",metadata.cliVersion))
      fail("SETUP_UPGRADE_SOURCE_INVALID");
    const response = execute(found.entry,["skills","show","jiguang-skill","--json"],
      {...environment,JIGUANG_NO_UPDATE_CHECK:"1"});
    let result;
    try { result = JSON.parse(response.stdout); } catch { fail("SETUP_UPGRADE_LOCAL_CHANGES"); }
    const expected = createHash("sha256").update("npm:"+metadata.cliPackage+"@"+metadata.cliVersion).digest("hex");
    if (response.status !== 0 || result.command !== "skills-show" || result.status !== "completed" ||
        result.data?.current !== metadata.cliVersion || result.data?.sourceDigest !== expected) fail("SETUP_UPGRADE_LOCAL_CHANGES");
  }
  function upgrade(approvalHash, automaticLease, backgroundControl) {
    const report = check();
    if (report.state !== "needs-update") return report;
    if (approvalHash !== report.approvalHash)
      fail("SETUP_UPGRADE_APPROVAL_REQUIRED");
    physicalDirectory(stateRoot, true, true);
    const lock = path.join(stateRoot, ".upgrade.lock");
    let fd;
    try {
      fd = openSync(lock, "wx", 0o600);
    } catch {
      fail("SETUP_UPGRADE_BUSY");
    }
    let identity;
    let runtimeChanged = false;
    let endSwitch;
    const claimSwitch=()=>Boolean(endSwitch=backgroundControl.beginSwitch());
    try {
      identity = fstatSync(fd);
      if (presentRecovery(stateRoot)) fail("SETUP_UPGRADE_BUSY");
      writeLockOwner(fd, JSON.stringify({ pid: process.pid }) + "\n");
      const confirmed = check();
      if (confirmed.approvalHash !== approvalHash)
        fail("SETUP_UPGRADE_PLAN_CHANGED");
      const origin = source(),
        found = selected(),
        target = report.plan.targetVersion;
      if (automaticLease) {
        if (!automaticLease.active() || !patchEligible(metadata.cliVersion,target,report.plan.channel))
          fail("SETUP_UPGRADE_PLAN_CHANGED");
        if (origin.kind === "managed") verifyManagedSkill(found);
        if (found.route === "private") {
          if (found.installSource !== "public-npm") fail("SETUP_UPGRADE_SOURCE_INVALID");
          verifyReleasePackage(found.directory);
          verifyReleasePackage(found.productDirectory);
        }
        if (origin.kind === "standalone") {
          const baseline = JSON.parse(origin.files.get("reference/source-info.json")).files;
          const files = [...origin.files].filter(([name]) => name !== "reference/source-info.json");
          if (!baseline || Object.keys(baseline).length !== files.length || files.some(([name,bytes]) =>
            createHash("sha256").update(bytes).digest("hex") !== baseline[name])) fail("SETUP_UPGRADE_LOCAL_CHANGES");
        }
      }
      if (backgroundControl && found.route === "existing") {
        const launcher=found.launcher??found.entry, directory=path.dirname(path.dirname(launcher));
        const manifest=readJson(path.join(directory,"package.json"));
        if(manifest.exports?.["./runtime-generation"]?.default!=="./dist/distribution/generation.js")
          return {state:"manual-required",reason:"UPGRADE_ORIGINAL_CHANNEL_REQUIRED",target};
        const reply=execute(launcher,["__background-update",autoUpdateControl(home,skillRoot).status().revision,"--skill"],environment,undefined,300000);
        if(reply.errorCode==="ETIMEDOUT"){runtimeChanged=true;fail("SETUP_UPGRADE_GLOBAL_TIMEOUT");}
        if(reply.status!==0)fail("SETUP_UPGRADE_GLOBAL_FAILED");
        const response=JSON.parse(reply.stdout);
        if(!["updated","up_to_date"].includes(response.state))return {...response,target};
        const active=activeHost(directory,target);
        if(!active)fail("SETUP_UPGRADE_VERIFY_FAILED");
        if(origin.kind==="managed")return {state:"updated",target,reloadRequired:true,originalCommandExecuted:false};
        const files=bundleFiles({entry:path.join(active.directory,"dist/index.js")},target);
        if(!automaticLease.active())return {state:"disabled",target};
        automaticLease.applying({current:metadata.cliVersion,target,plan:report.plan});
        const activation=activateStandalone(files,origin,{entry:path.join(active.directory,"dist/index.js")},identity,automaticLease.active,claimSwitch);
        if(activation.state)return {...activation,target};
        return {state:"updated",target,reloadRequired:true,originalCommandExecuted:false,...activation};
      }
      if (!backgroundControl) automaticLease?.applying({current:metadata.cliVersion,target,plan:report.plan});
      let next;
      if (found.route === "existing") {
        runtimeChanged = true;
        const launcher=found.launcher??found.entry;
        const execution = execute(
          launcher,
          automaticLease ? ["auto-update","run","--plan",digest(report.plan.hostPlan),"--json"] : [
            "upgrade",
            "--version",
            target,
            "--channel",
            report.plan.channel,
            "--yes",
            "--json",
          ],
          { ...environment, JIGUANG_NO_UPDATE_CHECK: "1" },
          undefined,
          240000,
        );
        if(execution.errorCode==="ETIMEDOUT")fail("SETUP_UPGRADE_GLOBAL_TIMEOUT");
        let donePayload;
        try {
          donePayload = JSON.parse(execution.stdout);
        } catch {
          fail("SETUP_UPGRADE_GLOBAL_FAILED");
        }
        if (execution.status !== 0 || donePayload?.status !== "completed")
          throw Object.assign(Error("SETUP_UPGRADE_GLOBAL_FAILED"), {
            completedGroups: Number.isSafeInteger(
              donePayload?.data?.completedGroups,
            )
              ? donePayload.data.completedGroups
              : undefined,
          });
        const done = donePayload.data;
        if (automaticLease && done?.state==="manual-required")
          return {state:done.state,reason:done.reason,target};
        if (done?.state !== "updated") fail("SETUP_UPGRADE_VERIFY_FAILED");
        runtimeChanged = true;
        const active=activeHost?.(path.dirname(path.dirname(launcher)),target);
        next = {entry:active ? path.join(active.directory,"dist/index.js") : launcher};
      } else {
        next = prepare(target);
        runtimeChanged = true;
      }
      const files = bundleFiles(next, target);
      if (backgroundControl) {
        if (origin.kind!=="standalone"&&!claimSwitch())return {state:"pending-switch",target};
        if (!automaticLease.active()) return {state:"disabled",target};
        if (source().binding !== origin.binding) fail("SETUP_UPGRADE_SOURCE_CHANGED");
        automaticLease.applying({current:metadata.cliVersion,target,plan:report.plan});
      }
      let activation = {};
      if (origin.kind === "standalone")
        activation = activateStandalone(files, origin, next, identity,automaticLease?.active,backgroundControl?claimSwitch:undefined);
      else if (found.route === "private") {
        if (automaticLease) verifyManagedSkill(found);
        if (automaticLease && !automaticLease.active()) return {state:"disabled",target};
        const result = execute(
          next.entry,
          ["skills", "install", "jiguang-skill", "--json"],
          { ...environment, JIGUANG_NO_UPDATE_CHECK: "1" },
        );
        let payload;
        try {
          payload = JSON.parse(result.stdout);
        } catch {
          fail("SETUP_UPGRADE_ACTIVATION_FAILED");
        }
        if (
          result.status !== 0 ||
          payload?.status !== "completed" ||
          payload.data?.current !== target
        )
          fail("SETUP_UPGRADE_ACTIVATION_FAILED");
      }
      if(activation.state)return {...activation,target};
      return {
        state: "updated",
        currentVersion: metadata.cliVersion,
        targetVersion: target,
        reloadRequired: true,
        ...activation,
        next: "reload-skill-before-next-task",
        originalCommandExecuted: false,
      };
    } catch (error) {
      return {
        state: "failed",
        code: /^SETUP_[A-Z_]+$/u.test(error.message)
          ? error.message
          : "SETUP_UPGRADE_FAILED",
        ...(error.message === "SETUP_UPGRADE_CHECK_FAILED" ? checkFailure(error.requestFailure,now()) : {}),
        runtimeChanged,
        runtimeState: runtimeChanged ? "possibly-changed" : "unchanged",
        ...(Number.isSafeInteger(error.completedGroups)
          ? { completedGroups: error.completedGroups }
          : {}),
        recoveryReceipt: display(journal),
        skillReloadRequired: runtimeChanged,
        next: "inspect-installed-versions-before-retry",
      };
    } finally {
      endSwitch?.();
      closeSync(fd);
      try {
        const current = lstatSync(lock);
        if (
          identity &&
          current.dev === identity.dev &&
          current.ino === identity.ino &&
          !current.isSymbolicLink()
        )
          rmSync(lock);
      } catch {
        /* 仅释放自己的锁。 */
      }
    }
  }
  function defer(skipVersion) {
    const report = check();
    const target = report.plan?.targetVersion ?? report.latestVersion;
    if (!target || (skipVersion !== undefined && skipVersion !== target))
      fail("SETUP_UPGRADE_PLAN_CHANGED");
    save({
      ...saved(),
      lastPromptAt: now(),
      ...(skipVersion ? { skippedVersion: skipVersion } : {}),
    });
    return {
      state: skipVersion ? "skipped" : "deferred",
      targetVersion: target,
    };
  }
  function notify(verifiedRuntime) {
    if (environment.JIGUANG_NO_UPDATE_CHECK === "1") return;
    try {
      const report = check({ automatic: true, verifiedRuntime });
      if (report.state !== "update-available") return;
      const previous = saved(),
        time = now();
      if (
        previous.skippedVersion === report.latestVersion ||
        (previous.lastPromptAt <= time && time - previous.lastPromptAt < day)
      )
        return;
      save({ ...previous, lastPromptAt: time });
      process.stderr.write(
        `jiguang-skill: UPDATE_AVAILABLE ${metadata.cliVersion} -> ${report.latestVersion}；可选择立即更新、稍后提醒或跳过此版本。通过 runtime.mjs upgrade --check 查看计划；应用市场安装请先更新原渠道。\n`,
      );
    } catch {
      /* 检查失败不改变原业务结果，也不自动安装或登录。 */
    }
  }
  function autoUpdate(action, automatic = false, found, retry) {
    const control = updateControl ?? autoUpdateControl(home,skillRoot);
    if (action === "enable" || action === "disable") return control.set(action === "enable");
    const status = control.status();
    if (action === "status") return status;
    if (action !== "run") fail("SETUP_ARGUMENT_INVALID");
    if (!status.enabled) return {state:"disabled"};
    if (!currentWrapper()) return {state:"skipped"};
    if (automatic && environment.JIGUANG_NO_UPDATE_CHECK === "1") return {state:"skipped"};
    const lease = control.claim(status.revision);
    if (!lease) return {state:"busy",reason:"SETUP_UPGRADE_BUSY"};
    const record = result => {
      if(result.state==="busy")return result;
      const hint = result.requestFailure?.stage==="local-version-check" ? "本地版本检查未完成，请核对 Node 和私有运行时，再执行 auto-update run。" : updateHint(result.reason);
      if (hint) result = {...result,hint};
      // 旧 worker 只可为自己已切换到当前目标的成功事务写入共享结果。
      if(!currentWrapper() && (result.state!=="updated" || !currentWrapper(result.target??result.targetVersion)))return result;
      if(result.state==="retry-later" && !result.retryAt)result={...result,retryAt:now()+60_000};
      control.record({...result,revision:status.revision,current:metadata.cliVersion,at:now()});
      if(automatic && !retry && result.requestFailure?.reason==="process-timeout" && retryLocalCheck)
        globalThis.queueMicrotask(()=>retryLocalCheck({revision:status.revision,checkedAt:result.checkedAt}));
      return result;
    };
    try {
      if (!lease.active()) return {state:"disabled"};
      const last = control.status().lastRun;
      if (retry?.background && retry.revision!==status.revision) return {state:"skipped"};
      if (retry && !retry.background && (retry.revision!==status.revision || retry.checkedAt!==last?.checkedAt ||
          last?.revision!==status.revision || last?.state!=="retry-later" ||
          last?.requestFailure?.reason!=="process-timeout")) return {state:"skipped"};
      if (last?.state === "paused" && last.revision === status.revision) return last;
      if (automatic && (!retry||retry.background) && last?.state === "retry-later" && now() < (last.retryAt ?? last.at+60_000)) return last;
      const available = check({automatic,verifiedRuntime:found,retry:retry?.background ? undefined : retry,background:Boolean(retry?.background)});
      if (available.state === "check-unavailable") return record({...available,state:"retry-later",reason:available.code});
      if (!["needs-update","update-available"].includes(available.state)) return record(available);
      const target = available.plan?.targetVersion ?? available.latestVersion;
      if (!patchEligible(metadata.cliVersion,target,available.plan?.channel ?? available.channel))
        return record({state:"manual-required",reason:"SETUP_STABLE_PATCH_ONLY",target});
      const plan = automatic ? check() : available;
      if (plan.state !== "needs-update") return record(plan);
      if (plan.plan.targetVersion !== target || plan.skipped || automatic && saved().lastPromptAt > now()-day) return record({state:"skipped",target});
      const result = upgrade(plan.approvalHash,lease,retry?.background ? (activity??control) : undefined);
      if (result.state !== "failed") return record(result);
      if (!result.runtimeChanged&&result.code==="SETUP_DOWNLOAD_UNAVAILABLE")
        return record({...result,state:"retry-later",reason:result.code,target,retryAt:now()+60_000});
      return record({...result,state:!result.runtimeChanged && result.code === "SETUP_UPGRADE_CHECK_FAILED" ? "retry-later" : "paused",reason:result.code});
    } catch (error) {
      return record({...(error.message === "SETUP_UPGRADE_CHECK_FAILED" ? checkFailure(error.requestFailure,now()) : {}),state:error.message === "SETUP_UPGRADE_CHECK_FAILED" ? "retry-later" : "paused",reason:/^SETUP_[A-Z_]+$/u.test(error.message)?error.message:"SETUP_UPGRADE_FAILED"});
    } finally {lease.close();}
  }
  return { check, upgrade, defer, notify, autoUpdate };
}

/** 显式恢复使用新版运行时中的稳定入口，原 Skill 目录缺失时仍可执行。 */
export function recoverSkillUpgrade(
  receiptFile,
  {
    home = homedir(),
    plainFile = readRuntimeFile,
    physicalDirectory = runtimeDirectory,
    checkpoint = () => {},
  } = {},
) {
  const root = path.join(home, ".jiguang-cli", "state", "skill-updates");
  const relative = path.relative(root, path.resolve(receiptFile));
  if (!/^[a-f0-9]{64}[/\\]transaction\.json$/u.test(relative))
    fail("SETUP_UPGRADE_RECOVERY_INVALID");
  const directory = path.dirname(receiptFile);
  physicalDirectory(directory);
  const original = plainFile(receiptFile, 16384).toString("utf8"),
    receipt = JSON.parse(original);
  if (
    ![1,2].includes(receipt.schemaVersion) ||
    receipt.homeBinding !== digest(realpathSync(home)) ||
    !path.isAbsolute(receipt.root ?? "") ||
    receipt.parent !== path.dirname(receipt.root) ||
    path.dirname(receipt.backup ?? "") !== receipt.parent ||
    path.dirname(receipt.staged ?? "") !== receipt.parent ||
    !/^\.jiguang-skill-backup-[a-f0-9-]{36}$/u.test(
      path.basename(receipt.backup),
    ) ||
    !/^\.jiguang-skill-update-[a-f0-9-]{36}$/u.test(
      path.basename(receipt.staged),
    ) ||
    path.basename(directory) !== digest(receipt.root)
  )
    fail("SETUP_UPGRADE_RECOVERY_INVALID");
  // 恢复声明先独占；新升级即使抢到短窗口中的空锁，也会看到声明并停止。
  const claim = path.join(directory, ".recovery.lock"),
    lock = path.join(directory, ".upgrade.lock");
  // 独占同一入口的切换，避免两个恢复者并发清理同一个死进程锁。
  const stable = receipt.schemaVersion === 2;
  const leave = stable ? autoUpdateControl(home, receipt.root).beginSwitch() : undefined;
  if (stable && !leave) fail("SETUP_UPGRADE_BUSY");
  const binding = digest(original);
  const ownerRecord = (stat) => JSON.stringify({pid:process.pid,
    ...(stable ? {recovery:binding,dev:stat.dev,ino:stat.ino} : {})}) + "\n";
  const previousRecovery = (owner, stat) => stable && owner.recovery === binding &&
    owner.dev === stat.dev && owner.ino === stat.ino;
  function retire(file, allowUpgradeOwner = false) {
    const stat = lstatSync(file, {throwIfNoEntry:false});
    if (!stat) return;
    let owner;
    try { owner = JSON.parse(plainFile(file, 1024)); }
    catch { fail("SETUP_UPGRADE_BUSY"); }
    if (!Number.isSafeInteger(owner?.pid) || owner.pid < 1) fail("SETUP_UPGRADE_BUSY");
    if (!updateOwnerExited(owner.pid)) fail("SETUP_UPGRADE_BUSY");
    const originalOwner = allowUpgradeOwner && stat.dev === receipt.lock?.dev &&
      stat.ino === receipt.lock.ino && owner.pid === receipt.lock.pid;
    if (stat.isSymbolicLink() || !(originalOwner || previousRecovery(owner, stat)))
      fail("SETUP_UPGRADE_RECOVERY_CHANGED");
    const still = lstatSync(file);
    if (still.dev !== stat.dev || still.ino !== stat.ino) fail("SETUP_UPGRADE_RECOVERY_CHANGED");
    rmSync(file);
  }
  function acquire(file) {
    try { return openSync(file,"wx",0o600); } catch { fail("SETUP_UPGRADE_BUSY"); }
  }
  let claimFd, claimIdentity, fd, identity;
  const release = (file, handle, owned) => {
    if (handle !== undefined) closeSync(handle);
    if (!owned) return;
    try {
      const current = lstatSync(file);
      if (
        !current.isSymbolicLink() &&
        current.dev === owned.dev &&
        current.ino === owned.ino
      )
        rmSync(file);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  };
  try {
    if (stable) retire(claim);
    claimFd = acquire(claim);
    claimIdentity = fstatSync(claimFd);
    writeFileSync(claimFd, ownerRecord(claimIdentity));
    retire(lock, true);
    fd = acquire(lock);
    identity = fstatSync(fd);
    writeFileSync(fd, ownerRecord(identity));
    // 持有与升级相同的锁后重新核对所有恢复依据。
    if (plainFile(receiptFile, 16384).toString("utf8") !== original)
      fail("SETUP_UPGRADE_RECOVERY_CHANGED");
    physicalDirectory(receipt.parent);
    const parent = lstatSync(receipt.parent);
    if (
      parent.dev !== receipt.parentIdentity?.dev ||
      parent.ino !== receipt.parentIdentity?.ino
    )
      fail("SETUP_UPGRADE_RECOVERY_CHANGED");
    checkpoint("recovery-locked");
    const matches = (directory, expected) => {
      try {
        const stat = lstatSync(directory);
        return (
          !stat.isSymbolicLink() &&
          stat.dev === expected?.dev &&
          stat.ino === expected?.ino &&
          fileDigest(
            readSkillTree(directory, { plainFile, physicalDirectory }),
          ) === expected.digest
        );
      } catch (error) {
        if (error.code === "ENOENT") return false;
        throw error;
      }
    };
    // 旧入口可能无法识别僵尸进程。原树已核实恢复后，收尾收据持有者的发布锁和更新状态。
    const restored = (changed) => {
      if (process.platform === "linux")
        autoUpdateControl(home, receipt.root).finishInterruptedUpdate(receipt.lock?.pid);
      return { state: "restored", changed, ...(changed ? {reloadRequired:true} : {}) };
    };
    if (matches(receipt.root, receipt.old)) return restored(false);
    if(receipt.schemaVersion===2) {
      const stat=lstatSync(receipt.root);
      if(stat.isSymbolicLink() || stat.dev!==receipt.old.dev || stat.ino!==receipt.old.ino ||
         !matches(receipt.backup,{...receipt.old,...receipt.backupIdentity}))fail("SETUP_UPGRADE_RECOVERY_CHANGED");
      const options={plainFile,physicalDirectory};
      const old=readSkillTree(receipt.backup,options);
      // 已完成升级会清除 staged。恢复前固定整代的逐文件摘要，进程中止后
      // 仍可校验混合目录的每个成员，且无需保留第二份新版内容。
      if (!/^[a-f0-9]{64}$/u.test(receipt.next?.digest)) fail("SETUP_UPGRADE_RECOVERY_INVALID");
      const manifest = path.join(directory, "restore-" + receipt.next.digest + ".json");
      const current = readSkillTree(receipt.root,options);
      let hashes;
      if (fileDigest(current) === receipt.next.digest) hashes = fileHashes(current);
      else if (matches(receipt.staged,receipt.next)) hashes = fileHashes(readSkillTree(receipt.staged,options));
      if (hashes) {
        const tmp = manifest + "." + randomUUID();
        try {
          writeFileSync(tmp, JSON.stringify(hashes), {flag:"wx",mode:0o600});
          renameSync(tmp,manifest);
        } finally { rmSync(tmp,{force:true}); }
      } else {
        try { hashes = JSON.parse(plainFile(manifest,2*1024*1024)); }
        catch { fail("SETUP_UPGRADE_RECOVERY_CHANGED"); }
      }
      if (digest(hashes) !== receipt.next.digest) fail("SETUP_UPGRADE_RECOVERY_CHANGED");
      const allowed = new Map(hashes), existing = new Map(fileHashes(current));
      const prior = new Map(fileHashes(old));
      for (const name of new Set([...existing.keys(),...allowed.keys(),...prior.keys()])) {
        const value = existing.get(name);
        if (value !== allowed.get(name) && value !== prior.get(name)) fail("SETUP_UPGRADE_RECOVERY_CHANGED");
      }
      publishFiles(receipt.root,current,old,physicalDirectory,checkpoint);
      if(!matches(receipt.root,receipt.old))fail("SETUP_UPGRADE_RECOVERY_CHANGED");
      rmSync(manifest);
      return restored(true);
    }
    if (!matches(receipt.backup, receipt.old))
      fail("SETUP_UPGRADE_RECOVERY_CHANGED");
    let current;
    try {
      current = lstatSync(receipt.root);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (current) {
      if (!matches(receipt.root, receipt.next))
        fail("SETUP_UPGRADE_RECOVERY_CHANGED");
      renameSync(
        receipt.root,
        path.join(
          receipt.parent,
          ".jiguang-skill-recovered-new-" + randomUUID(),
        ),
      );
    }
    renameSync(receipt.backup, receipt.root);
    return restored(true);
  } finally {
    try {
      release(lock, fd, identity);
    } finally {
      try { release(claim, claimFd, claimIdentity); } finally { leave?.(); }
    }
  }
}

function presentRecovery(directory) {
  try {
    lstatSync(path.join(directory, ".recovery.lock"));
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

let direct = false;
try {
  direct =
    Boolean(process.argv[1]) && path.basename(process.argv[1]) === "runtime-upgrade.mjs" &&
    pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url;
} catch {
  /* 被导入时不执行恢复。 */
}
if (direct) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== "--recover")
      fail("SETUP_ARGUMENT_INVALID");
    const report = recoverSkillUpgrade(path.resolve(process.argv[3]));
    process.stdout.write(JSON.stringify(report) + "\n");
  } catch (error) {
    process.stdout.write(
      JSON.stringify({
        state: "failed",
        code: /^SETUP_[A-Z_]+$/u.test(error.message)
          ? error.message
          : "SETUP_UPGRADE_RECOVERY_FAILED",
      }) + "\n",
    );
    process.exitCode = 2;
  }
}
