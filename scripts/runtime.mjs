// jiguang-standalone-runtime-v1
// 0.1.5
import "node:module";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statfsSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { URL, fileURLToPath, pathToFileURL } from "node:url";
import { Buffer as Buffer$1 } from "node:buffer";
import { setTimeout } from "node:timers/promises";
// npm-runtime.mjs
/** 仅由已经运行的 Node 和固定系统前缀派生；不读取 PATH 或 npm 环境入口。 */
function npmCandidates(executable, platform) {
	const paths = platform === "win32" ? path.win32 : path.posix;
	const directory = paths.dirname(executable);
	const prefix = paths.dirname(directory);
	const candidates = [
		{
			root: paths.join(directory, "node_modules/npm"),
			anchor: directory
		},
		{
			root: paths.join(prefix, "lib/node_modules/npm"),
			anchor: prefix,
			homebrew: platform === "darwin" && ["/usr/local", "/opt/homebrew"].includes(prefix)
		},
		{
			root: paths.join(prefix, "node_modules/npm"),
			anchor: prefix
		}
	];
	if (platform === "win32") for (const folder of ["Program Files", "Program Files (x86)"]) {
		const anchor = paths.join(paths.parse(executable).root, folder, "nodejs");
		candidates.push({
			root: paths.join(anchor, "node_modules/npm"),
			anchor
		});
	}
	else for (const anchor of platform === "darwin" ? [
		"/usr",
		"/usr/local",
		"/opt/homebrew"
	] : ["/usr", "/usr/local"]) {
		candidates.push({
			root: paths.join(anchor, "lib/node_modules/npm"),
			anchor,
			homebrew: platform === "darwin" && anchor !== "/usr"
		});
		candidates.push({
			root: paths.join(anchor, "share/nodejs/npm"),
			anchor
		});
	}
	return candidates.filter((candidate, index) => candidates.findIndex((other) => other.root === candidate.root) === index);
}
function inside(root, target) {
	const relative = path.relative(root, target);
	return !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`);
}
function trustedChain(target, anchor, platform) {
	if (!inside(anchor, target)) throw new Error("NPM_UNAVAILABLE");
	let current = target;
	while (true) {
		const stat = lstatSync(current);
		if (stat.isSymbolicLink() || !stat.isFile() && !stat.isDirectory() || realpathSync(current) !== current) throw new Error("NPM_UNAVAILABLE");
		if (platform !== "win32" && ((stat.mode & 18) !== 0 || stat.uid !== 0 && stat.uid !== process.getuid?.())) throw Object.assign(/* @__PURE__ */ new Error("NPM_UNAVAILABLE"), { permission: {
			path: current,
			mode: (stat.mode & 4095).toString(8).padStart(4, "0"),
			source: "npm"
		} });
		if (current === anchor) break;
		current = path.dirname(current);
	}
}
/** 开发引导在依赖/编译产物不存在时也可运行；与宿主同一可信候选契约，由等价矩阵约束。 */
function validateNpmCandidate(candidate, platform) {
	try {
		try {
			lstatSync(candidate.root);
		} catch (error) {
			if (error.code === "ENOENT") return void 0;
			throw error;
		}
		const anchor = path.resolve(candidate.anchor);
		const root = realpathSync(candidate.root);
		if (root !== path.resolve(candidate.root)) {
			const relative = path.relative(anchor, root).split(path.sep).join("/");
			if (!candidate.homebrew || !/^Cellar\/node(?:@\d+)?\/\d+\.\d+\.\d+(?:_\d+)?\/lib\/node_modules\/npm$/u.test(relative)) throw new Error("NPM_UNAVAILABLE");
			trustedChain(path.dirname(path.resolve(candidate.root)), anchor, platform);
		}
		trustedChain(root, anchor, platform);
		if (!lstatSync(root).isDirectory()) throw new Error("NPM_UNAVAILABLE");
		const manifestPath = path.join(root, "package.json");
		const cli = path.join(root, "bin/npm-cli.js");
		for (const file of [manifestPath, cli]) {
			trustedChain(file, anchor, platform);
			const stat = lstatSync(file);
			if (!stat.isFile() || stat.size === 0 || stat.size > 65536) throw new Error("NPM_UNAVAILABLE");
		}
		const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
		if (manifest?.name !== "npm" || typeof manifest.version !== "string" || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u.test(manifest.version) || manifest.bin?.npm !== "bin/npm-cli.js") throw new Error("NPM_UNAVAILABLE");
		return cli;
	} catch (error) {
		if (error.message === "NPM_UNAVAILABLE") throw error;
		throw new Error("NPM_UNAVAILABLE", { cause: error });
	}
}
/** 返回受信安装位置中的 npm 脚本；缺失或不安全保留稳定错误码，权限问题另附诊断字段。 */
function resolveNpmCli(node = process.execPath) {
	let executable;
	try {
		executable = realpathSync(node);
	} catch {
		throw new Error("NPM_UNAVAILABLE");
	}
	for (const candidate of npmCandidates(executable, process.platform)) {
		const cli = validateNpmCandidate(candidate, process.platform);
		if (cli) return cli;
	}
	throw new Error("NPM_UNAVAILABLE");
}
// runtime-files.mjs
const fail$2 = (code) => {
	throw Error(code);
};
const present = (filename) => {
	try {
		lstatSync(filename);
		return true;
	} catch (error) {
		if (error.code === "ENOENT") return false;
		throw error;
	}
};
function updateOwnerExited(pid) {
	if (!Number.isSafeInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
	} catch (error) {
		return error.code === "ESRCH";
	}
	if (process.platform !== "linux") return false;
	const filename = "/proc/" + pid + "/stat";
	function zombieStart() {
		const row = readFileSync(filename, "utf8");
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
		if (!proc.isDirectory() || statfsSync("/proc").type !== 40864 || lstatSync(filename).dev !== proc.dev || lstatSync(status).dev !== proc.dev) return false;
		return /^NSpid:[ \t]*(.*)$/mu.exec(readFileSync(status, "utf8"))?.[1].trim() === String(process.pid) && zombieStart() === start;
	} catch {
		return false;
	}
}
function plainFile(filename, maximum = 65536) {
	const full = path.resolve(filename);
	if (realpathSync(full) !== full) fail$2("SETUP_PATH_UNSAFE");
	const before = lstatSync(full);
	if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > maximum || process.platform !== "win32" && (before.uid !== 0 && before.uid !== process.getuid?.() || (before.mode & 18) !== 0)) fail$2("SETUP_FILE_UNSAFE");
	const fd = openSync(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
	try {
		const opened = fstatSync(fd);
		if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) fail$2("SETUP_FILE_CHANGED");
		const bytes = readFileSync(fd), after = fstatSync(fd), current = lstatSync(full);
		if (bytes.length !== opened.size || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs || current.dev !== opened.dev || current.ino !== opened.ino || current.isSymbolicLink()) fail$2("SETUP_FILE_CHANGED");
		return bytes;
	} finally {
		closeSync(fd);
	}
}
function physicalDirectory(directory, create = false, privateMode = false) {
	const target = path.resolve(directory), parsed = path.parse(target);
	let current = parsed.root;
	for (const part of target.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
		current = path.join(current, part);
		if (!present(current)) {
			if (!create) return false;
			try {
				mkdirSync(current, { mode: 448 });
			} catch (error) {
				if (error.code !== "EEXIST") throw error;
			}
		}
		const stat = lstatSync(current);
		if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(current) !== current) fail$2("SETUP_PATH_UNSAFE");
		const rejectPermission = () => {
			throw Object.assign(Error("SETUP_PERMISSION_INVALID"), { permission: {
				path: current,
				mode: (stat.mode & 4095).toString(8).padStart(4, "0")
			} });
		};
		if (process.platform !== "win32" && (stat.uid !== 0 && stat.uid !== process.getuid?.() || (stat.mode & 18) !== 0 && !(stat.uid === 0 && (stat.mode & 512) !== 0))) rejectPermission();
		if (current === target && process.platform !== "win32" && (stat.uid !== 0 && stat.uid !== process.getuid?.() || (stat.mode & 18) !== 0 || privateMode && (stat.uid !== process.getuid?.() || (stat.mode & 63) !== 0))) rejectPermission();
	}
	return true;
}
const officialNodeVersion = "v26.15.1";
const nodeDistribution = "node-v26.15.1-darwin-arm64";
const nodeArchiveDigest = "6c0bb15defe2f5ce840456c1fbb47a9e53a5783ae6a6da0014b73bb81f0d2d20";
const nodeArchiveLimit = 41943040;
function trustedNodeExecutable(executable) {
	const file = lstatSync(executable);
	if (!physicalDirectory(path.dirname(executable)) || !file.isFile() || file.nlink !== 1 || realpathSync(executable) !== executable || (file.mode & 18) !== 0 || file.uid !== 0 && file.uid !== process.getuid?.()) fail$2("SETUP_NODE_UNTRUSTED");
	return executable;
}
const nodeHome = (home) => path.join(home, ".jiguang-cli", "data", "skill-node");
const officialNode = (home) => path.join(nodeHome(home), nodeDistribution, "bin", "node");
const runtimeNodeVersion = (home, executable) => executable === officialNode(home) ? officialNodeVersion : process.version;
function cachedRuntimeNode(home) {
	if (process.platform !== "darwin" || process.arch !== "arm64") return;
	const root = nodeHome(home), release = path.join(root, nodeDistribution);
	if (!present(release)) return;
	if (!physicalDirectory(root, false, true) || !physicalDirectory(release)) fail$2("SETUP_NODE_UNTRUSTED");
	const node = trustedNodeExecutable(officialNode(home));
	if (!plainFile(path.join(release, ".jiguang-node-provenance"), 256).equals(nodeProof(node))) fail$2("SETUP_NODE_UNTRUSTED");
	return node;
}
function nodeProof(node) {
	const stat = lstatSync(node, { bigint: true });
	return Buffer$1.from([
		nodeArchiveDigest,
		stat.dev,
		stat.ino,
		stat.size,
		stat.ctimeNs
	].join("\n") + "\n");
}
/** 只有已获授权的全局双包引导可以调用。结果在私有根内单次原子就位。 */
async function prepareRuntimeNode(home) {
	const current = cachedRuntimeNode(home);
	if (current) return current;
	if (process.platform !== "darwin" || process.arch !== "arm64") fail$2("SETUP_NODE_UNSUPPORTED");
	if (process.env.npm_config_offline === "true") fail$2("SETUP_NODE_DOWNLOAD_OFFLINE");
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
			response = await globalThis.fetch("https://nodejs.org/dist/v26.15.1/" + nodeDistribution + ".tar.xz", {
				redirect: "error",
				signal: globalThis.AbortSignal.timeout(9e4)
			});
		} catch {
			fail$2("SETUP_NODE_DOWNLOAD_UNAVAILABLE");
		}
		if (!response.ok || response.redirected || !response.body || Number(response.headers.get("content-length")) > nodeArchiveLimit) {
			await response.body?.cancel().catch(() => void 0);
			fail$2("SETUP_NODE_DOWNLOAD_UNAVAILABLE");
		}
		const hash = createHash("sha256");
		const handle = openSync(archive, "wx", 384);
		let size = 0;
		try {
			for await (const chunk of response.body) {
				size += chunk.byteLength;
				if (size > nodeArchiveLimit) fail$2("SETUP_NODE_DOWNLOAD_INVALID");
				hash.update(chunk);
				writeFileSync(handle, chunk);
			}
		} catch (error) {
			if (error.message === "SETUP_NODE_DOWNLOAD_INVALID") throw error;
			fail$2("SETUP_NODE_DOWNLOAD_UNAVAILABLE");
		} finally {
			closeSync(handle);
		}
		if (!size || hash.digest("hex") !== "6c0bb15defe2f5ce840456c1fbb47a9e53a5783ae6a6da0014b73bb81f0d2d20") fail$2("SETUP_NODE_DOWNLOAD_INVALID");
		if (spawnSync("/usr/bin/tar", [
			"-xJf",
			archive,
			"-C",
			staging
		], {
			env: { PATH: "/usr/bin:/bin" },
			stdio: "ignore",
			timeout: 3e4
		}).status !== 0) fail$2("SETUP_NODE_EXTRACTION_FAILED");
		const extracted = path.join(staging, nodeDistribution);
		const node = trustedNodeExecutable(path.join(extracted, "bin", "node"));
		const version = spawnSync(node, ["--version"], {
			env: { PATH: "/usr/bin:/bin" },
			encoding: "utf8",
			timeout: 1e4
		});
		if (version.status !== 0 || version.stdout.trim() !== "v26.15.1") fail$2("SETUP_NODE_EXTRACTION_FAILED");
		writeFileSync(path.join(extracted, ".jiguang-node-provenance"), nodeProof(node), {
			mode: 384,
			flag: "wx"
		});
		const beforeCommit = lstatSync(root);
		if (beforeCommit.dev !== identity.dev || beforeCommit.ino !== identity.ino || !physicalDirectory(root, false, true)) fail$2("SETUP_PATH_CHANGED");
		try {
			renameSync(extracted, destination);
		} catch (error) {
			if (!["EEXIST", "ENOTEMPTY"].includes(error.code) || !cachedRuntimeNode(home)) throw error;
		}
		return cachedRuntimeNode(home);
	} finally {
		const parent = lstatSync(root, { throwIfNoEntry: false });
		const stage = lstatSync(staging, { throwIfNoEntry: false });
		if (parent?.dev === identity.dev && parent.ino === identity.ino && stage?.dev === stageIdentity.dev && stage.ino === stageIdentity.ino) rmSync(staging, {
			recursive: true,
			force: true
		});
	}
}
function patchEligible(current, target, channel) {
	const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;
	const from = stable.exec(current), to = stable.exec(target);
	return channel === "latest" && Boolean(from && to && from[1] === to[1] && from[2] === to[2] && BigInt(to[3]) > BigInt(from[3]));
}
function updateHint(reason) {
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
function autoUpdateControl(home, installation, history, executable = process.execPath) {
	const root = path.join(home, ".jiguang-cli", "state", "auto-update");
	const key = createHash("sha256").update(installation).digest("hex");
	const policyFile = path.join(root, "policy.json");
	const resultFile = path.join(root, key + ".json");
	const lockFile = path.join(root, key + ".lock");
	function read(file) {
		if (!physicalDirectory(root, false, true) || !present(file)) return void 0;
		return JSON.parse(plainFile(file, 65536).toString("utf8"));
	}
	function write(file, data) {
		physicalDirectory(root, true, true);
		const tmp = path.join(root, randomUUID());
		writeFileSync(tmp, JSON.stringify(data), {
			flag: "wx",
			mode: 384
		});
		try {
			renameSync(tmp, file);
		} finally {
			if (present(tmp)) unlinkSync(tmp);
		}
	}
	function policy() {
		const value = read(policyFile);
		if (value === void 0) return {
			enabled: true,
			revision: "default"
		};
		if (typeof value?.enabled !== "boolean" || typeof value.revision !== "string") fail$2("SETUP_AUTO_UPDATE_POLICY_INVALID");
		return value;
	}
	function publish(file, owner) {
		if (present(file)) return false;
		const staged = mkdtempSync(path.join(root, ".lock-"));
		try {
			writeFileSync(path.join(staged, "owner.json"), JSON.stringify(owner), {
				flag: "wx",
				mode: 384
			});
			try {
				renameSync(staged, file);
			} catch (error) {
				if ([
					"EEXIST",
					"ENOTEMPTY",
					"ENOTDIR",
					"EISDIR"
				].includes(error.code)) return false;
				if (["EPERM", "EACCES"].includes(error.code) && present(file)) return false;
				throw error;
			}
			return true;
		} finally {
			rmSync(staged, {
				recursive: true,
				force: true
			});
		}
	}
	function snapshot(file) {
		let stat;
		try {
			stat = lstatSync(file, { bigint: true });
		} catch (error) {
			if (error.code === "ENOENT") return;
			throw error;
		}
		const result = {
			dev: stat.dev,
			ino: stat.ino,
			ctime: stat.ctimeNs
		};
		try {
			const bytes = plainFile(stat.isDirectory() ? path.join(file, "owner.json") : file, 1024);
			if (stat.isFile() && bytes.length === 0) return {
				...result,
				empty: true
			};
			const value = JSON.parse(bytes);
			if (Number.isSafeInteger(value?.pid) && value.pid > 0 && typeof value.nonce === "string" && /^[a-zA-Z0-9-]{1,64}$/u.test(value.nonce)) return {
				...result,
				owner: {
					pid: value.pid,
					at: value.at,
					nonce: value.nonce
				},
				directory: stat.isDirectory()
			};
		} catch {}
		try {
			const current = lstatSync(file, { bigint: true });
			if (current.dev !== stat.dev || current.ino !== stat.ino) return { changed: true };
		} catch (error) {
			if (error.code === "ENOENT") return;
			throw error;
		}
		return result;
	}
	function dead(owner) {
		return updateOwnerExited(owner?.pid);
	}
	function status() {
		const current = snapshot(lockFile);
		const config = policy();
		const last = read(resultFile) ?? history?.(config.revision);
		const hint = last?.requestFailure?.stage === "local-version-check" ? last.hint : updateHint(last?.reason);
		const lockReason = current?.empty ? "UPGRADE_LEGACY_EMPTY_LOCK" : "UPGRADE_LOCK_OWNER_UNKNOWN";
		return {
			...config,
			lastRun: last ? {
				...last,
				...hint ? { hint } : {}
			} : null,
			pending: Boolean(current),
			...current ? {
				lockFile,
				owner: current.owner ?? null,
				...!current.owner ? {
					lockReason,
					lockHint: updateHint(lockReason)
				} : {}
			} : {}
		};
	}
	function set(enabled) {
		write(policyFile, {
			enabled,
			revision: randomUUID()
		});
		return status();
	}
	function release(file, token) {
		if (snapshot(file)?.owner?.nonce !== token) return;
		const retired = path.join(root, ".done-" + path.basename(file) + "-" + token);
		renameSync(file, retired);
		rmSync(retired, {
			recursive: true,
			force: true
		});
	}
	function recoverable(lock) {
		if (lock?.owner) return dead(lock.owner);
		return lock?.empty && present(policyFile) && lstatSync(policyFile, { bigint: true }).mtimeNs > lock.ctime;
	}
	function claim(revision, interruptedOwner) {
		physicalDirectory(root, true, true);
		const token = {
			pid: process.pid,
			at: Date.now(),
			nonce: randomUUID()
		};
		if (interruptedOwner || !publish(lockFile, token)) {
			const old = snapshot(lockFile);
			if (interruptedOwner && (old?.owner?.nonce !== interruptedOwner.nonce || old.owner.pid !== interruptedOwner.pid)) return;
			if (!recoverable(old)) return;
			const guard = lockFile + ".recover";
			if (!publish(guard, token)) {
				const previous = snapshot(guard);
				if (!previous?.directory || !dead(previous.owner)) return;
				try {
					renameSync(guard, guard + ".interrupted-" + previous.owner.nonce);
				} catch (error) {
					if ([
						"ENOENT",
						"EEXIST",
						"ENOTEMPTY",
						"EPERM",
						"EACCES"
					].includes(error.code)) return;
					throw error;
				}
				if (!publish(guard, token)) return;
			}
			try {
				const current = snapshot(lockFile);
				if (!current || current.dev !== old.dev || current.ino !== old.ino || current.owner?.nonce !== old.owner?.nonce || !recoverable(current)) return;
				const last = read(resultFile);
				if (interruptedOwner && (last?.state !== "applying" || last.nonce !== interruptedOwner.nonce)) return;
				if (last?.state === "applying" && (!current.owner || last.nonce === current.owner.nonce)) write(resultFile, {
					...last,
					revision,
					state: "paused",
					reason: "UPGRADE_INTERRUPTED",
					recovery: "inspect-installation-before-enable"
				});
				const retired = lockFile + ".retired-" + token.nonce;
				renameSync(lockFile, retired);
				rmSync(retired, {
					recursive: true,
					force: true
				});
				if (!publish(lockFile, token)) return;
			} finally {
				release(guard, token.nonce);
			}
		}
		const active = () => {
			const current = policy();
			return current.enabled && current.revision === revision && snapshot(lockFile)?.owner?.nonce === token.nonce;
		};
		function applying(details) {
			if (!active()) fail$2("SETUP_UPGRADE_PLAN_CHANGED");
			write(resultFile, {
				state: "applying",
				revision,
				nonce: token.nonce,
				at: Date.now(),
				...details
			});
		}
		return {
			active,
			close: () => release(lockFile, token.nonce),
			applying
		};
	}
	const switching = path.join(root, key + ".switch");
	const readers = path.join(root, key + ".readers");
	function useToken() {
		return {
			pid: process.pid,
			at: Date.now(),
			nonce: randomUUID()
		};
	}
	function retireDeadWriter(writer) {
		if (!writer?.owner || !dead(writer.owner)) return false;
		try {
			renameSync(switching, switching + ".interrupted-" + writer.owner.nonce);
		} catch (error) {
			if (![
				"ENOENT",
				"EEXIST",
				"ENOTEMPTY",
				"EPERM",
				"EACCES"
			].includes(error.code)) throw error;
			if (snapshot(switching)?.owner?.nonce === writer.owner.nonce) fail$2("SETUP_UPGRADE_RECOVERY_REQUIRED");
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
	function businessStateAccess(operation) {
		try {
			return operation();
		} catch (error) {
			if (![
				"EACCES",
				"EPERM",
				"EROFS"
			].includes(error.code)) throw error;
			throw Object.assign(/* @__PURE__ */ new Error("SETUP_STATE_NOT_WRITABLE"), { requiredDirectory: "~/.jiguang-cli/state/auto-update" });
		}
	}
	async function enterBusiness({ immutable = false } = {}) {
		businessStateAccess(() => physicalDirectory(readers, true, true));
		const owner = useToken();
		const file = path.join(readers, owner.nonce);
		for (;;) {
			if (!businessStateAccess(() => publish(file, owner))) fail$2("SETUP_UPGRADE_BUSY");
			const writer = snapshot(switching);
			if (!writer) return () => release(file, owner.nonce);
			release(file, owner.nonce);
			if (writer.changed) continue;
			if (!writer.owner) fail$2("SETUP_UPGRADE_RECOVERY_REQUIRED");
			if (retireDeadWriter(writer)) continue;
			if (immutable) return () => {};
			await setTimeout(20);
		}
	}
	function beginSwitch() {
		physicalDirectory(readers, true, true);
		const owner = useToken();
		if (!publish(switching, owner)) {
			if (!retireDeadWriter(snapshot(switching)) || !publish(switching, owner)) return;
		}
		const close = () => release(switching, owner.nonce);
		try {
			for (const name of readdirSync(readers)) {
				const file = path.join(readers, name);
				const reader = snapshot(file);
				if (!reader) continue;
				if (reader.directory && reader.owner?.nonce === name && dead(reader.owner)) release(file, name);
				else if (reader.directory && name === reader.owner?.nonce + ".done-" + reader.owner?.nonce && dead(reader.owner)) release(file, reader.owner.nonce);
				else {
					close();
					return;
				}
			}
			return close;
		} catch (error) {
			close();
			throw error;
		}
	}
	function schedule(entry, args, environment) {
		if (environment.JIGUANG_NO_UPDATE_CHECK === "1") return;
		const current = status(), last = current.lastRun;
		if (!current.enabled || current.pending && !recoverable(snapshot(lockFile))) return;
		if (last?.revision === current.revision) {
			if (last.state === "paused" || last.state === "retry-later" && Date.now() < last.retryAt) return;
			if ([
				"up-to-date",
				"up_to_date",
				"local_newer",
				"manual-required",
				"needs-channel-update"
			].includes(last.state) && Date.now() >= last.at && Date.now() - last.at < 864e5) return;
		}
		const child = spawn(executable, [
			entry,
			...args,
			current.revision
		], {
			detached: true,
			windowsHide: true,
			stdio: "ignore",
			shell: false,
			env: environment
		});
		child.once("error", () => {});
		child.unref();
	}
	return {
		status,
		set,
		claim,
		enterBusiness,
		beginSwitch,
		finishInterruptedUpdate,
		schedule,
		record: (result) => write(resultFile, result)
	};
}
function temporaryNpmDownload(output) {
	if (typeof output !== "string" || output.length > 65536) return false;
	try {
		const code = JSON.parse(output)?.error?.code;
		return [
			"EAI_AGAIN",
			"ETIMEDOUT",
			"ESOCKETTIMEDOUT",
			"ECONNRESET",
			"ECONNREFUSED",
			"ENETUNREACH",
			"EHOSTUNREACH",
			"E429",
			"E502",
			"E503",
			"E504"
		].includes(code);
	} catch {
		return false;
	}
}
function verifyReleasePackage(directory) {
	const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
	const manifest = JSON.parse(plainFile(path.join(directory, "package.json")).toString("utf8"));
	const expected = manifest.jiguangUpdateDigest;
	delete manifest.jiguangUpdateDigest;
	if (!/^[0-9a-f]{64}$/u.test(expected ?? "")) fail$2("SETUP_UPGRADE_LOCAL_CHANGES");
	const inventory = [];
	let total = 0;
	function visit(root) {
		for (const entry of readdirSync(root, { withFileTypes: true })) {
			if (root === directory && entry.name === "node_modules") continue;
			const file = path.join(root, entry.name);
			if (entry.isDirectory()) {
				visit(file);
				continue;
			}
			if (!entry.isFile() || inventory.length >= 8192) fail$2("SETUP_UPGRADE_LOCAL_CHANGES");
			const name = path.relative(directory, file).split(path.sep).join("/");
			const bytes = name === "package.json" ? Buffer$1.from(JSON.stringify(manifest)) : plainFile(file, 33554432);
			total += bytes.length;
			if (total > 134217728) fail$2("SETUP_UPGRADE_LOCAL_CHANGES");
			inventory.push([name, hash(bytes)]);
		}
	}
	if (!physicalDirectory(directory)) fail$2("SETUP_UPGRADE_LOCAL_CHANGES");
	visit(directory);
	if (hash(JSON.stringify(inventory.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))) !== expected) fail$2("SETUP_UPGRADE_LOCAL_CHANGES");
}
// runtime-upgrade.mjs
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const version = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;
const fail$1 = (code) => {
	throw Error(code);
};
const day = 864e5;
const metadataReasons = /* @__PURE__ */ new Set([
	"dns-not-found",
	"dns-temporary",
	"connection-refused",
	"connection-reset",
	"network-unreachable",
	"connect-timeout",
	"request-timeout",
	"tls-certificate",
	"tls-handshake",
	"network-unknown",
	"service-unavailable",
	"invalid-json",
	"invalid-encoding",
	"invalid-shape",
	"response-too-large",
	"redirect-rejected",
	"unexpected-status",
	"unexpected-content-type",
	"unexpected-content-encoding"
]);
const localProbeReasons = /* @__PURE__ */ new Set([
	"process-timeout",
	"process-start-failed",
	"process-exited",
	"invalid-result"
]);
function checkFailure(details, time) {
	if (details?.stage === "local-version-check" && localProbeReasons.has(details.reason)) return {
		checkedAt: new Date(time).toISOString(),
		retryAt: time + 6e4,
		requestFailure: {
			stage: "local-version-check",
			reason: details.reason
		}
	};
	const reason = metadataReasons.has(details?.reason) ? details.reason : "network-unknown";
	return {
		checkedAt: new Date(time).toISOString(),
		retryAt: time + 6e4,
		requestFailure: {
			stage: "upgrade-metadata",
			reason
		}
	};
}
function matchesSkillVersion(text, expected) {
	const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(text)?.[1] ?? "";
	const entries = [...(/^metadata:\r?\n((?: {2}[^\r\n]*\r?\n?)*)/mu.exec(header)?.[1] ?? "").matchAll(/^ {2}version:\s*([^\r\n]+)$/gmu)];
	if (entries.length !== 1) return false;
	const value = entries[0][1].trim();
	return [
		expected,
		"\"" + expected + "\"",
		"'" + expected + "'"
	].includes(value);
}
function skillKind(files, expectedVersion) {
	const text = files.get("SKILL.md")?.toString("utf8") ?? "";
	if (!/^name: jiguang-skill\s*$/mu.test(text) || !matchesSkillVersion(text, expectedVersion)) fail$1("SETUP_UPGRADE_SOURCE_INVALID");
	const distribution = /^ {2}distribution: ["']?([a-z-]+)["']?\s*$/mu.exec(text)?.[1];
	const info = files.has("reference/source-info.json") ? JSON.parse(files.get("reference/source-info.json").toString("utf8")) : void 0;
	if (distribution !== "cli-managed" && (info?.schemaVersion !== 1 || info.skill !== "jiguang-skill" || info.distribution !== distribution)) fail$1("SETUP_UPGRADE_SOURCE_INVALID");
	const kind = distribution === "marketplace" ? "marketplace" : distribution === "standalone" ? "standalone" : distribution === "cli-managed" ? "managed" : "unknown";
	if (kind === "unknown") fail$1("SETUP_UPGRADE_SOURCE_INVALID");
	return kind;
}
function readSkillTree(root, { plainFile, physicalDirectory }) {
	if (!physicalDirectory(root)) fail$1("SETUP_UPGRADE_SOURCE_INVALID");
	const files = /* @__PURE__ */ new Map();
	let size = 0, directories = 0;
	const visit = (directory, relative = "") => {
		if (++directories > 512 || relative.split("/").length > 32) fail$1("SETUP_UPGRADE_SOURCE_INVALID");
		for (const item of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
			const name = relative ? relative + "/" + item.name : item.name, filename = path.join(directory, item.name);
			if (item.isDirectory()) {
				physicalDirectory(filename);
				visit(filename, name);
			} else if (item.isFile()) {
				const bytes = plainFile(filename, 2097152);
				size += bytes.length;
				if (size > 16777216 || files.size >= 512) fail$1("SETUP_UPGRADE_SOURCE_INVALID");
				files.set(name, bytes);
			} else fail$1("SETUP_UPGRADE_SOURCE_INVALID");
		}
	};
	visit(root);
	return files;
}
const fileHashes = (files) => [...files].sort(([a], [b]) => a.localeCompare(b, "en")).map(([name, bytes]) => [name, createHash("sha256").update(bytes).digest("hex")]);
const fileDigest = (files) => digest(fileHashes(files));
const sealedEntry = (files) => files.get("scripts/runtime.mjs")?.toString("utf8").startsWith("// jiguang-standalone-runtime-v1\n");
function copyTree(files, destination, physicalDirectory) {
	for (const [name, bytes] of files) {
		const target = path.join(destination, name);
		physicalDirectory(path.dirname(target), true);
		writeFileSync(target, bytes, {
			flag: "wx",
			mode: 384
		});
	}
}
function publishFiles(root, before, after, physicalDirectory, checkpoint = () => {}) {
	const current = readSkillTree(root, {
		plainFile,
		physicalDirectory
	});
	const names = /* @__PURE__ */ new Set([
		...before.keys(),
		...after.keys(),
		...current.keys()
	]);
	const same = (a, b) => a === b || Boolean(a && b && a.equals(b));
	for (const name of names) {
		const value = current.get(name);
		if (!same(value, before.get(name)) && !same(value, after.get(name))) fail$1("SETUP_UPGRADE_RECOVERY_CHANGED");
	}
	const scratch = path.join(path.dirname(root), ".jiguang-skill-file-" + randomUUID());
	for (const name of [...names].sort((a, b) => Number(a === "scripts/runtime.mjs") - Number(b === "scripts/runtime.mjs"))) {
		const value = after.get(name), prior = current.get(name);
		if (same(value, prior)) continue;
		const target = path.join(root, name);
		physicalDirectory(path.dirname(target), true);
		let actual;
		try {
			actual = plainFile(target, 2097152);
		} catch (error) {
			if (error.code !== "ENOENT") throw error;
		}
		if (!same(actual, prior)) fail$1("SETUP_UPGRADE_RECOVERY_CHANGED");
		if (value) {
			writeFileSync(scratch, value, {
				mode: 384,
				flag: "wx"
			});
			try {
				renameSync(scratch, target);
			} finally {
				rmSync(scratch, { force: true });
			}
		} else rmSync(target);
		checkpoint("file-published", {
			root,
			name
		});
	}
}
/** 仅协调现有 CLI 版本查询与运行时安装，不增加网络出口或执行下载脚本。 */
function createSkillUpgrade({ home, metadata, skillRoot, selected, prepare, execute, environment, plainFile, physicalDirectory, now = Date.now, checkpoint = () => {}, retryLocalCheck, activity, updateControl, activeHost, currentWrapper = () => true, writeLockOwner = writeFileSync }) {
	skillRoot = path.resolve(skillRoot);
	const stateRoot = path.join(home, ".jiguang-cli", "state", "skill-updates", digest(skillRoot));
	const stateFile = path.join(stateRoot, "state.json");
	const journal = path.join(stateRoot, "transaction.json");
	const display = (filename) => filename.startsWith(home + path.sep) ? "~/" + path.relative(home, filename).split(path.sep).join("/") : filename;
	const readJson = (filename, maximum = 16384) => JSON.parse(plainFile(filename, maximum).toString("utf8"));
	const tree = (root) => readSkillTree(root, {
		plainFile,
		physicalDirectory
	});
	function source() {
		const files = tree(skillRoot);
		const kind = skillKind(files, metadata.cliVersion);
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
				files: fileDigest(files)
			}),
			files
		};
	}
	function saved() {
		try {
			const value = readJson(stateFile);
			return value.schemaVersion === 1 && value.currentVersion === metadata.cliVersion ? value : {};
		} catch {
			return {};
		}
	}
	function save(value) {
		physicalDirectory(stateRoot, true, true);
		const temporary = path.join(stateRoot, ".state-" + randomUUID());
		writeFileSync(temporary, JSON.stringify({
			...value,
			schemaVersion: 1,
			currentVersion: metadata.cliVersion
		}) + "\n", {
			mode: 384,
			flag: "wx"
		});
		try {
			renameSync(temporary, stateFile);
		} finally {
			try {
				rmSync(temporary);
			} catch {}
		}
	}
	function cliResult(found, args, timeout = 15e3) {
		const probe = args.length === 3 && args[0] === "upgrade" && args[1] === "--check" && args[2] === "--json";
		function localFailure(reason) {
			throw Object.assign(Error("SETUP_UPGRADE_CHECK_FAILED"), checkFailure({
				stage: "local-version-check",
				reason
			}, now()));
		}
		const result = execute(found.entry, args, {
			...environment,
			JIGUANG_NO_UPDATE_CHECK: "1",
			...probe ? { JIGUANG_SKILL_VERSION_PROBE: "1" } : {}
		}, void 0, timeout);
		if (result.errorCode || result.signal) localFailure(result.errorCode === "ETIMEDOUT" ? "process-timeout" : result.signal ? "process-exited" : "process-start-failed");
		let payload;
		try {
			payload = JSON.parse(result.stdout);
		} catch {
			localFailure("invalid-result");
		}
		if (result.status !== 0 || payload?.status !== "completed" || payload.command !== "upgrade") {
			if (!payload?.data?.requestFailure) localFailure(result.status !== 0 ? "process-exited" : "invalid-result");
			throw Object.assign(Error("SETUP_UPGRADE_CHECK_FAILED"), checkFailure(payload.data.requestFailure, now()));
		}
		return payload.data;
	}
	function latest(found, automatic, retry, background) {
		const previous = saved(), time = now();
		if (automatic && !retry && previous.checkedAt <= time && time - previous.checkedAt < (previous.check ? day : 6e4)) return previous.check;
		let result;
		try {
			result = cliResult(found, [
				"upgrade",
				"--check",
				"--json"
			], automatic && !retry && !background ? 1200 : process.platform === "win32" ? 45e3 : 15e3);
		} catch (error) {
			const diagnostic = checkFailure(error.requestFailure, time);
			if (!automatic) throw Object.assign(error, diagnostic);
			save({
				...previous,
				checkedAt: time,
				check: null,
				requestFailure: diagnostic.requestFailure
			});
			return;
		}
		if (!result || !version.test(result.latestVersion ?? "") || result.currentVersion !== metadata.cliVersion || !["latest", "beta"].includes(result.channel) || ![
			"update_available",
			"up_to_date",
			"local_newer"
		].includes(result.status)) fail$1("SETUP_UPGRADE_CHECK_FAILED");
		const check = {
			status: result.status,
			latestVersion: result.latestVersion,
			channel: result.channel
		};
		save({
			...previous,
			checkedAt: time,
			check
		});
		return check;
	}
	function check({ automatic = false, verifiedRuntime, retry, background } = {}) {
		if (!metadata.publicInstallEnabled) return {
			state: "blocked",
			code: "SETUP_PUBLIC_RUNTIME_UNAVAILABLE"
		};
		const found = (automatic ? verifiedRuntime : void 0) ?? selected();
		if (!found) return {
			state: "needs-install",
			code: "SETUP_NOT_READY",
			next: "check-and-install-runtime-first"
		};
		const update = latest(found, automatic, retry, background);
		if (!update) {
			const previous = saved();
			return {
				state: "check-unavailable",
				code: "SETUP_UPGRADE_CHECK_FAILED",
				...checkFailure(previous.requestFailure, Number.isSafeInteger(previous.checkedAt) ? previous.checkedAt : now())
			};
		}
		if (update.status !== "update_available") return {
			state: "up-to-date",
			currentVersion: metadata.cliVersion,
			...update ? { latestVersion: update.latestVersion } : {}
		};
		if (automatic) return {
			state: "update-available",
			currentVersion: metadata.cliVersion,
			...update
		};
		const origin = source();
		if (origin.kind === "marketplace" || !origin.writable) return {
			state: "needs-channel-update",
			code: origin.kind === "marketplace" ? "SETUP_MARKETPLACE_UPDATE_REQUIRED" : "SETUP_UPGRADE_PERMISSION_REQUIRED",
			...update,
			next: "update-skill-through-original-channel"
		};
		if (found.buildTarget !== "release") return {
			state: "blocked",
			code: "SETUP_UPGRADE_DEBUG_MANUAL_REQUIRED"
		};
		let hostPlan;
		if (found.route === "existing") {
			const preview = cliResult({
				...found,
				entry: found.launcher ?? found.entry
			}, [
				"upgrade",
				"--version",
				update.latestVersion,
				"--channel",
				update.channel,
				"--dry-run",
				"--json"
			]);
			if (preview?.state !== "planned" || preview.plan?.targetVersion !== update.latestVersion) fail$1("SETUP_UPGRADE_CHECK_FAILED");
			hostPlan = {
				...preview.plan,
				currentVersion: metadata.cliVersion
			};
		} else if (origin.kind === "managed" && !skillRoot.startsWith(path.join(home, ".jiguang-cli", "skills", "jiguang-skill") + path.sep)) return {
			state: "needs-channel-update",
			code: "SETUP_UPGRADE_SOURCE_INVALID",
			next: "update-original-cli-or-skill-channel"
		};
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
			runtimeDirectory: found.route === "private" ? `~/.jiguang-cli/data/skill-runtime/${update.latestVersion}-${process.platform}-${process.arch}/` : "existing-cli-installation",
			sourceBinding: origin.binding,
			hostBinding: digest({
				entry: realpathSync(found.entry),
				hostPlan
			}),
			...hostPlan ? { hostPlan } : {},
			backup: origin.kind === "standalone" ? "sibling-directory-before-activation" : "managed-previous-version",
			recoveryReceipt: display(journal),
			recoveryProgram: display(path.join(found.route === "private" ? path.join(home, ".jiguang-cli/data/skill-runtime", `${update.latestVersion}-${process.platform}-${process.arch}`, "node_modules", metadata.cliPackage) : path.dirname(path.dirname(found.entry)), "skills/jiguang-skill/scripts/runtime-upgrade.mjs")),
			login: false
		};
		return {
			state: "needs-update",
			plan,
			approvalHash: digest(plan),
			skipped: saved().skippedVersion === update.latestVersion
		};
	}
	function bundleFiles(found, target) {
		const root = path.join(path.dirname(path.dirname(found.entry)), "skills", "jiguang-skill"), files = tree(root);
		const info = JSON.parse(files.get("reference/runtime-packages.json")?.toString("utf8") ?? "null");
		const text = files.get("SKILL.md")?.toString("utf8") ?? "";
		if (info?.cliPackage !== metadata.cliPackage || info.cliVersion !== target || info.productVersion !== target || info.buildTarget !== "release" || !info.publicInstallEnabled || !matchesSkillVersion(text, target) || !files.has("scripts/runtime.mjs") || !files.has("scripts/runtime-upgrade.mjs") || !files.has("scripts/runtime-files.mjs")) fail$1("SETUP_UPGRADE_VERIFY_FAILED");
		return files;
	}
	function activateStandalone(files, origin, runtimeFound, lockIdentity, assertActive, claimSwitch) {
		if (source().binding !== origin.binding) fail$1("SETUP_UPGRADE_SOURCE_CHANGED");
		const parent = path.dirname(skillRoot);
		physicalDirectory(parent);
		const staged = path.join(parent, ".jiguang-skill-update-" + randomUUID()), backup = path.join(parent, ".jiguang-skill-backup-" + randomUUID());
		mkdirSync(staged, { mode: 448 });
		const stagedIdentity = lstatSync(staged), parentIdentity = lstatSync(parent);
		let preserveStaged = false;
		try {
			const next = new Map(files);
			const packageRoot = path.dirname(path.dirname(runtimeFound.entry));
			const resources = path.join(packageRoot, "standalone");
			if (physicalDirectory(resources)) {
				const overlay = tree(resources);
				const required = [
					"SKILL.md",
					"README.md",
					"LICENSE.md",
					"reference/package-info.json",
					"reference/source-info.json"
				];
				if (overlay.size !== required.length || required.some((name) => !overlay.has(name))) fail$1("SETUP_UPGRADE_VERIFY_FAILED");
				for (const [name, bytes] of overlay) next.set(name, bytes);
				const target = JSON.parse(files.get("reference/runtime-packages.json")).cliVersion;
				const info = JSON.parse(overlay.get("reference/package-info.json"));
				if (skillKind(next, target) !== "standalone" || [
					info.skillVersion,
					info.cliVersion,
					info.productVersion
				].some((version) => version !== target)) fail$1("SETUP_UPGRADE_VERIFY_FAILED");
				const descriptor = JSON.parse(next.get("reference/source-info.json"));
				const members = [...next].filter(([name]) => name !== "reference/source-info.json");
				if (!descriptor.files || Object.keys(descriptor.files).length !== members.length || members.some(([name, bytes]) => descriptor.files[name] !== createHash("sha256").update(bytes).digest("hex"))) fail$1("SETUP_UPGRADE_VERIFY_FAILED");
			} else {
				if (origin.files.has("README.md") || origin.files.has("reference/package-info.json")) fail$1("SETUP_UPGRADE_VERIFY_FAILED");
				for (const [name, bytes] of origin.files) if ((name.startsWith("assets/") || name.startsWith("agents/") || name === "LICENSE.md") && !next.has(name)) next.set(name, bytes);
				next.set("reference/source-info.json", origin.files.get("reference/source-info.json"));
				next.set("SKILL.md", Buffer$1.from(next.get("SKILL.md").toString("utf8").replace(/^ {2}distribution:.*$/mu, "  distribution: \"standalone\"")));
				const descriptor = JSON.parse(next.get("reference/source-info.json"));
				descriptor.files = Object.fromEntries([...next].filter(([name]) => name !== "reference/source-info.json").map(([name, bytes]) => [name, createHash("sha256").update(bytes).digest("hex")]));
				next.set("reference/source-info.json", Buffer$1.from(JSON.stringify(descriptor)));
			}
			copyTree(next, staged, physicalDirectory);
			const stable = sealedEntry(origin.files);
			if (stable && !sealedEntry(next)) fail$1("SETUP_UPGRADE_VERIFY_FAILED");
			const expected = fileDigest(next);
			if (fileDigest(tree(staged)) !== expected || source().binding !== origin.binding) fail$1("SETUP_UPGRADE_SOURCE_CHANGED");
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
					digest: fileDigest(origin.files)
				},
				next: {
					dev: stagedIdentity.dev,
					ino: stagedIdentity.ino,
					digest: expected
				},
				parentIdentity: {
					dev: parentIdentity.dev,
					ino: parentIdentity.ino
				},
				lock: {
					dev: lockIdentity.dev,
					ino: lockIdentity.ino,
					pid: process.pid
				}
			};
			if (claimSwitch && !claimSwitch()) return { state: "pending-switch" };
			if (stable) {
				mkdirSync(backup, { mode: 448 });
				copyTree(origin.files, backup, physicalDirectory);
				if (fileDigest(tree(backup)) !== receipt.old.digest) fail$1("SETUP_UPGRADE_SOURCE_CHANGED");
				const stat = lstatSync(backup);
				receipt.schemaVersion = 2;
				receipt.backupIdentity = {
					dev: stat.dev,
					ino: stat.ino
				};
			}
			const pending = path.join(stateRoot, ".transaction-" + randomUUID());
			writeFileSync(pending, JSON.stringify(receipt) + "\n", {
				mode: 384,
				flag: "wx"
			});
			renameSync(pending, journal);
			checkpoint("before-backup", {
				root: skillRoot,
				backup,
				staged,
				journal
			});
			const currentParent = lstatSync(parent), currentStage = lstatSync(staged);
			if (realpathSync(parent) !== parent || currentParent.dev !== parentIdentity.dev || currentParent.ino !== parentIdentity.ino || currentStage.dev !== stagedIdentity.dev || currentStage.ino !== stagedIdentity.ino || currentStage.isSymbolicLink() || source().binding !== origin.binding) fail$1("SETUP_UPGRADE_SOURCE_CHANGED");
			if (assertActive && !assertActive()) {
				rmSync(journal);
				fail$1("SETUP_UPGRADE_PLAN_CHANGED");
			}
			if (stable) try {
				checkpoint("after-backup", {
					root: skillRoot,
					backup,
					staged,
					journal
				});
				publishFiles(skillRoot, origin.files, next, physicalDirectory, checkpoint);
				checkpoint("after-activation", {
					root: skillRoot,
					backup,
					staged,
					journal
				});
				if (fileDigest(tree(skillRoot)) !== expected) fail$1("SETUP_UPGRADE_VERIFY_FAILED");
			} catch (error) {
				preserveStaged = true;
				publishFiles(skillRoot, next, origin.files, physicalDirectory);
				preserveStaged = false;
				throw error;
			}
			else {
				renameSync(skillRoot, backup);
				try {
					checkpoint("after-backup", {
						root: skillRoot,
						backup,
						staged,
						journal
					});
					renameSync(staged, skillRoot);
					checkpoint("after-activation", {
						root: skillRoot,
						backup,
						staged,
						journal
					});
					if (fileDigest(tree(skillRoot)) !== expected) fail$1("SETUP_UPGRADE_VERIFY_FAILED");
				} catch (error) {
					if (!lstatSync(backup).isDirectory()) throw error;
					const failed = path.join(parent, ".jiguang-skill-failed-" + randomUUID());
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
				recoveryProgram: display(path.join(path.dirname(path.dirname(runtimeFound.entry)), "skills/jiguang-skill/scripts/runtime-upgrade.mjs"))
			};
		} finally {
			try {
				const current = lstatSync(staged);
				if (!preserveStaged && current.dev === stagedIdentity.dev && current.ino === stagedIdentity.ino && !current.isSymbolicLink()) rmSync(staged, { recursive: true });
			} catch {}
		}
	}
	function verifyManagedSkill(found) {
		if (skillRoot !== path.join(home, ".jiguang-cli", "skills", "jiguang-skill", metadata.cliVersion)) fail$1("SETUP_UPGRADE_SOURCE_INVALID");
		const response = execute(found.entry, [
			"skills",
			"show",
			"jiguang-skill",
			"--json"
		], {
			...environment,
			JIGUANG_NO_UPDATE_CHECK: "1"
		});
		let result;
		try {
			result = JSON.parse(response.stdout);
		} catch {
			fail$1("SETUP_UPGRADE_LOCAL_CHANGES");
		}
		const expected = createHash("sha256").update("npm:" + metadata.cliPackage + "@" + metadata.cliVersion).digest("hex");
		if (response.status !== 0 || result.command !== "skills-show" || result.status !== "completed" || result.data?.current !== metadata.cliVersion || result.data?.sourceDigest !== expected) fail$1("SETUP_UPGRADE_LOCAL_CHANGES");
	}
	function upgrade(approvalHash, automaticLease, backgroundControl) {
		const report = check();
		if (report.state !== "needs-update") return report;
		if (approvalHash !== report.approvalHash) fail$1("SETUP_UPGRADE_APPROVAL_REQUIRED");
		physicalDirectory(stateRoot, true, true);
		const lock = path.join(stateRoot, ".upgrade.lock");
		let fd;
		try {
			fd = openSync(lock, "wx", 384);
		} catch {
			fail$1("SETUP_UPGRADE_BUSY");
		}
		let identity;
		let runtimeChanged = false;
		let endSwitch;
		const claimSwitch = () => Boolean(endSwitch = backgroundControl.beginSwitch());
		try {
			identity = fstatSync(fd);
			if (presentRecovery(stateRoot)) fail$1("SETUP_UPGRADE_BUSY");
			writeLockOwner(fd, JSON.stringify({ pid: process.pid }) + "\n");
			if (check().approvalHash !== approvalHash) fail$1("SETUP_UPGRADE_PLAN_CHANGED");
			const origin = source(), found = selected(), target = report.plan.targetVersion;
			if (automaticLease) {
				if (!automaticLease.active() || !patchEligible(metadata.cliVersion, target, report.plan.channel)) fail$1("SETUP_UPGRADE_PLAN_CHANGED");
				if (origin.kind === "managed") verifyManagedSkill(found);
				if (found.route === "private") {
					if (found.installSource !== "public-npm") fail$1("SETUP_UPGRADE_SOURCE_INVALID");
					verifyReleasePackage(found.directory);
					verifyReleasePackage(found.productDirectory);
				}
				if (origin.kind === "standalone") {
					const baseline = JSON.parse(origin.files.get("reference/source-info.json")).files;
					const files = [...origin.files].filter(([name]) => name !== "reference/source-info.json");
					if (!baseline || Object.keys(baseline).length !== files.length || files.some(([name, bytes]) => createHash("sha256").update(bytes).digest("hex") !== baseline[name])) fail$1("SETUP_UPGRADE_LOCAL_CHANGES");
				}
			}
			if (backgroundControl && found.route === "existing") {
				const launcher = found.launcher ?? found.entry, directory = path.dirname(path.dirname(launcher));
				if (readJson(path.join(directory, "package.json")).exports?.["./runtime-generation"]?.default !== "./dist/distribution/generation.js") return {
					state: "manual-required",
					reason: "UPGRADE_ORIGINAL_CHANNEL_REQUIRED",
					target
				};
				const reply = execute(launcher, [
					"__background-update",
					autoUpdateControl(home, skillRoot).status().revision,
					"--skill"
				], environment, void 0, 3e5);
				if (reply.errorCode === "ETIMEDOUT") {
					runtimeChanged = true;
					fail$1("SETUP_UPGRADE_GLOBAL_TIMEOUT");
				}
				if (reply.status !== 0) fail$1("SETUP_UPGRADE_GLOBAL_FAILED");
				const response = JSON.parse(reply.stdout);
				if (!["updated", "up_to_date"].includes(response.state)) return {
					...response,
					target
				};
				const active = activeHost(directory, target);
				if (!active) fail$1("SETUP_UPGRADE_VERIFY_FAILED");
				if (origin.kind === "managed") return {
					state: "updated",
					target,
					reloadRequired: true,
					originalCommandExecuted: false
				};
				const files = bundleFiles({ entry: path.join(active.directory, "dist/index.js") }, target);
				if (!automaticLease.active()) return {
					state: "disabled",
					target
				};
				automaticLease.applying({
					current: metadata.cliVersion,
					target,
					plan: report.plan
				});
				const activation = activateStandalone(files, origin, { entry: path.join(active.directory, "dist/index.js") }, identity, automaticLease.active, claimSwitch);
				if (activation.state) return {
					...activation,
					target
				};
				return {
					state: "updated",
					target,
					reloadRequired: true,
					originalCommandExecuted: false,
					...activation
				};
			}
			if (!backgroundControl) automaticLease?.applying({
				current: metadata.cliVersion,
				target,
				plan: report.plan
			});
			let next;
			if (found.route === "existing") {
				runtimeChanged = true;
				const launcher = found.launcher ?? found.entry;
				const execution = execute(launcher, automaticLease ? [
					"auto-update",
					"run",
					"--plan",
					digest(report.plan.hostPlan),
					"--json"
				] : [
					"upgrade",
					"--version",
					target,
					"--channel",
					report.plan.channel,
					"--yes",
					"--json"
				], {
					...environment,
					JIGUANG_NO_UPDATE_CHECK: "1"
				}, void 0, 24e4);
				if (execution.errorCode === "ETIMEDOUT") fail$1("SETUP_UPGRADE_GLOBAL_TIMEOUT");
				let donePayload;
				try {
					donePayload = JSON.parse(execution.stdout);
				} catch {
					fail$1("SETUP_UPGRADE_GLOBAL_FAILED");
				}
				if (execution.status !== 0 || donePayload?.status !== "completed") throw Object.assign(Error("SETUP_UPGRADE_GLOBAL_FAILED"), { completedGroups: Number.isSafeInteger(donePayload?.data?.completedGroups) ? donePayload.data.completedGroups : void 0 });
				const done = donePayload.data;
				if (automaticLease && done?.state === "manual-required") return {
					state: done.state,
					reason: done.reason,
					target
				};
				if (done?.state !== "updated") fail$1("SETUP_UPGRADE_VERIFY_FAILED");
				runtimeChanged = true;
				const active = activeHost?.(path.dirname(path.dirname(launcher)), target);
				next = { entry: active ? path.join(active.directory, "dist/index.js") : launcher };
			} else {
				next = prepare(target);
				runtimeChanged = true;
			}
			const files = bundleFiles(next, target);
			if (backgroundControl) {
				if (origin.kind !== "standalone" && !claimSwitch()) return {
					state: "pending-switch",
					target
				};
				if (!automaticLease.active()) return {
					state: "disabled",
					target
				};
				if (source().binding !== origin.binding) fail$1("SETUP_UPGRADE_SOURCE_CHANGED");
				automaticLease.applying({
					current: metadata.cliVersion,
					target,
					plan: report.plan
				});
			}
			let activation = {};
			if (origin.kind === "standalone") activation = activateStandalone(files, origin, next, identity, automaticLease?.active, backgroundControl ? claimSwitch : void 0);
			else if (found.route === "private") {
				if (automaticLease) verifyManagedSkill(found);
				if (automaticLease && !automaticLease.active()) return {
					state: "disabled",
					target
				};
				const result = execute(next.entry, [
					"skills",
					"install",
					"jiguang-skill",
					"--json"
				], {
					...environment,
					JIGUANG_NO_UPDATE_CHECK: "1"
				});
				let payload;
				try {
					payload = JSON.parse(result.stdout);
				} catch {
					fail$1("SETUP_UPGRADE_ACTIVATION_FAILED");
				}
				if (result.status !== 0 || payload?.status !== "completed" || payload.data?.current !== target) fail$1("SETUP_UPGRADE_ACTIVATION_FAILED");
			}
			if (activation.state) return {
				...activation,
				target
			};
			return {
				state: "updated",
				currentVersion: metadata.cliVersion,
				targetVersion: target,
				reloadRequired: true,
				...activation,
				next: "reload-skill-before-next-task",
				originalCommandExecuted: false
			};
		} catch (error) {
			return {
				state: "failed",
				code: /^SETUP_[A-Z_]+$/u.test(error.message) ? error.message : "SETUP_UPGRADE_FAILED",
				...error.message === "SETUP_UPGRADE_CHECK_FAILED" ? checkFailure(error.requestFailure, now()) : {},
				runtimeChanged,
				runtimeState: runtimeChanged ? "possibly-changed" : "unchanged",
				...Number.isSafeInteger(error.completedGroups) ? { completedGroups: error.completedGroups } : {},
				recoveryReceipt: display(journal),
				skillReloadRequired: runtimeChanged,
				next: "inspect-installed-versions-before-retry"
			};
		} finally {
			endSwitch?.();
			closeSync(fd);
			try {
				const current = lstatSync(lock);
				if (identity && current.dev === identity.dev && current.ino === identity.ino && !current.isSymbolicLink()) rmSync(lock);
			} catch {}
		}
	}
	function defer(skipVersion) {
		const report = check();
		const target = report.plan?.targetVersion ?? report.latestVersion;
		if (!target || skipVersion !== void 0 && skipVersion !== target) fail$1("SETUP_UPGRADE_PLAN_CHANGED");
		save({
			...saved(),
			lastPromptAt: now(),
			...skipVersion ? { skippedVersion: skipVersion } : {}
		});
		return {
			state: skipVersion ? "skipped" : "deferred",
			targetVersion: target
		};
	}
	function notify(verifiedRuntime) {
		if (environment.JIGUANG_NO_UPDATE_CHECK === "1") return;
		try {
			const report = check({
				automatic: true,
				verifiedRuntime
			});
			if (report.state !== "update-available") return;
			const previous = saved(), time = now();
			if (previous.skippedVersion === report.latestVersion || previous.lastPromptAt <= time && time - previous.lastPromptAt < day) return;
			save({
				...previous,
				lastPromptAt: time
			});
			process.stderr.write(`jiguang-skill: UPDATE_AVAILABLE ${metadata.cliVersion} -> ${report.latestVersion}；可选择立即更新、稍后提醒或跳过此版本。通过 runtime.mjs upgrade --check 查看计划；应用市场安装请先更新原渠道。\n`);
		} catch {}
	}
	function autoUpdate(action, automatic = false, found, retry) {
		const control = updateControl ?? autoUpdateControl(home, skillRoot);
		if (action === "enable" || action === "disable") return control.set(action === "enable");
		const status = control.status();
		if (action === "status") return status;
		if (action !== "run") fail$1("SETUP_ARGUMENT_INVALID");
		if (!status.enabled) return { state: "disabled" };
		if (!currentWrapper()) return { state: "skipped" };
		if (automatic && environment.JIGUANG_NO_UPDATE_CHECK === "1") return { state: "skipped" };
		const lease = control.claim(status.revision);
		if (!lease) return {
			state: "busy",
			reason: "SETUP_UPGRADE_BUSY"
		};
		const record = (result) => {
			if (result.state === "busy") return result;
			const hint = result.requestFailure?.stage === "local-version-check" ? "本地版本检查未完成，请核对 Node 和私有运行时，再执行 auto-update run。" : updateHint(result.reason);
			if (hint) result = {
				...result,
				hint
			};
			if (!currentWrapper() && (result.state !== "updated" || !currentWrapper(result.target ?? result.targetVersion))) return result;
			if (result.state === "retry-later" && !result.retryAt) result = {
				...result,
				retryAt: now() + 6e4
			};
			control.record({
				...result,
				revision: status.revision,
				current: metadata.cliVersion,
				at: now()
			});
			if (automatic && !retry && result.requestFailure?.reason === "process-timeout" && retryLocalCheck) globalThis.queueMicrotask(() => retryLocalCheck({
				revision: status.revision,
				checkedAt: result.checkedAt
			}));
			return result;
		};
		try {
			if (!lease.active()) return { state: "disabled" };
			const last = control.status().lastRun;
			if (retry?.background && retry.revision !== status.revision) return { state: "skipped" };
			if (retry && !retry.background && (retry.revision !== status.revision || retry.checkedAt !== last?.checkedAt || last?.revision !== status.revision || last?.state !== "retry-later" || last?.requestFailure?.reason !== "process-timeout")) return { state: "skipped" };
			if (last?.state === "paused" && last.revision === status.revision) return last;
			if (automatic && (!retry || retry.background) && last?.state === "retry-later" && now() < (last.retryAt ?? last.at + 6e4)) return last;
			const available = check({
				automatic,
				verifiedRuntime: found,
				retry: retry?.background ? void 0 : retry,
				background: Boolean(retry?.background)
			});
			if (available.state === "check-unavailable") return record({
				...available,
				state: "retry-later",
				reason: available.code
			});
			if (!["needs-update", "update-available"].includes(available.state)) return record(available);
			const target = available.plan?.targetVersion ?? available.latestVersion;
			if (!patchEligible(metadata.cliVersion, target, available.plan?.channel ?? available.channel)) return record({
				state: "manual-required",
				reason: "SETUP_STABLE_PATCH_ONLY",
				target
			});
			const plan = automatic ? check() : available;
			if (plan.state !== "needs-update") return record(plan);
			if (plan.plan.targetVersion !== target || plan.skipped || automatic && saved().lastPromptAt > now() - day) return record({
				state: "skipped",
				target
			});
			const result = upgrade(plan.approvalHash, lease, retry?.background ? activity ?? control : void 0);
			if (result.state !== "failed") return record(result);
			if (!result.runtimeChanged && result.code === "SETUP_DOWNLOAD_UNAVAILABLE") return record({
				...result,
				state: "retry-later",
				reason: result.code,
				target,
				retryAt: now() + 6e4
			});
			return record({
				...result,
				state: !result.runtimeChanged && result.code === "SETUP_UPGRADE_CHECK_FAILED" ? "retry-later" : "paused",
				reason: result.code
			});
		} catch (error) {
			return record({
				...error.message === "SETUP_UPGRADE_CHECK_FAILED" ? checkFailure(error.requestFailure, now()) : {},
				state: error.message === "SETUP_UPGRADE_CHECK_FAILED" ? "retry-later" : "paused",
				reason: /^SETUP_[A-Z_]+$/u.test(error.message) ? error.message : "SETUP_UPGRADE_FAILED"
			});
		} finally {
			lease.close();
		}
	}
	return {
		check,
		upgrade,
		defer,
		notify,
		autoUpdate
	};
}
/** 显式恢复使用新版运行时中的稳定入口，原 Skill 目录缺失时仍可执行。 */
function recoverSkillUpgrade(receiptFile, { home = homedir(), plainFile: plainFile$1 = plainFile, physicalDirectory: physicalDirectory$1 = physicalDirectory, checkpoint = () => {} } = {}) {
	const root = path.join(home, ".jiguang-cli", "state", "skill-updates");
	const relative = path.relative(root, path.resolve(receiptFile));
	if (!/^[a-f0-9]{64}[/\\]transaction\.json$/u.test(relative)) fail$1("SETUP_UPGRADE_RECOVERY_INVALID");
	const directory = path.dirname(receiptFile);
	physicalDirectory$1(directory);
	const original = plainFile$1(receiptFile, 16384).toString("utf8"), receipt = JSON.parse(original);
	if (![1, 2].includes(receipt.schemaVersion) || receipt.homeBinding !== digest(realpathSync(home)) || !path.isAbsolute(receipt.root ?? "") || receipt.parent !== path.dirname(receipt.root) || path.dirname(receipt.backup ?? "") !== receipt.parent || path.dirname(receipt.staged ?? "") !== receipt.parent || !/^\.jiguang-skill-backup-[a-f0-9-]{36}$/u.test(path.basename(receipt.backup)) || !/^\.jiguang-skill-update-[a-f0-9-]{36}$/u.test(path.basename(receipt.staged)) || path.basename(directory) !== digest(receipt.root)) fail$1("SETUP_UPGRADE_RECOVERY_INVALID");
	const claim = path.join(directory, ".recovery.lock"), lock = path.join(directory, ".upgrade.lock");
	const stable = receipt.schemaVersion === 2;
	const leave = stable ? autoUpdateControl(home, receipt.root).beginSwitch() : void 0;
	if (stable && !leave) fail$1("SETUP_UPGRADE_BUSY");
	const binding = digest(original);
	const ownerRecord = (stat) => JSON.stringify({
		pid: process.pid,
		...stable ? {
			recovery: binding,
			dev: stat.dev,
			ino: stat.ino
		} : {}
	}) + "\n";
	const previousRecovery = (owner, stat) => stable && owner.recovery === binding && owner.dev === stat.dev && owner.ino === stat.ino;
	function retire(file, allowUpgradeOwner = false) {
		const stat = lstatSync(file, { throwIfNoEntry: false });
		if (!stat) return;
		let owner;
		try {
			owner = JSON.parse(plainFile$1(file, 1024));
		} catch {
			fail$1("SETUP_UPGRADE_BUSY");
		}
		if (!Number.isSafeInteger(owner?.pid) || owner.pid < 1) fail$1("SETUP_UPGRADE_BUSY");
		if (!updateOwnerExited(owner.pid)) fail$1("SETUP_UPGRADE_BUSY");
		const originalOwner = allowUpgradeOwner && stat.dev === receipt.lock?.dev && stat.ino === receipt.lock.ino && owner.pid === receipt.lock.pid;
		if (stat.isSymbolicLink() || !(originalOwner || previousRecovery(owner, stat))) fail$1("SETUP_UPGRADE_RECOVERY_CHANGED");
		const still = lstatSync(file);
		if (still.dev !== stat.dev || still.ino !== stat.ino) fail$1("SETUP_UPGRADE_RECOVERY_CHANGED");
		rmSync(file);
	}
	function acquire(file) {
		try {
			return openSync(file, "wx", 384);
		} catch {
			fail$1("SETUP_UPGRADE_BUSY");
		}
	}
	let claimFd, claimIdentity, fd, identity;
	const release = (file, handle, owned) => {
		if (handle !== void 0) closeSync(handle);
		if (!owned) return;
		try {
			const current = lstatSync(file);
			if (!current.isSymbolicLink() && current.dev === owned.dev && current.ino === owned.ino) rmSync(file);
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
		if (plainFile$1(receiptFile, 16384).toString("utf8") !== original) fail$1("SETUP_UPGRADE_RECOVERY_CHANGED");
		physicalDirectory$1(receipt.parent);
		const parent = lstatSync(receipt.parent);
		if (parent.dev !== receipt.parentIdentity?.dev || parent.ino !== receipt.parentIdentity?.ino) fail$1("SETUP_UPGRADE_RECOVERY_CHANGED");
		checkpoint("recovery-locked");
		const matches = (directory, expected) => {
			try {
				const stat = lstatSync(directory);
				return !stat.isSymbolicLink() && stat.dev === expected?.dev && stat.ino === expected?.ino && fileDigest(readSkillTree(directory, {
					plainFile: plainFile$1,
					physicalDirectory: physicalDirectory$1
				})) === expected.digest;
			} catch (error) {
				if (error.code === "ENOENT") return false;
				throw error;
			}
		};
		const restored = (changed) => {
			if (process.platform === "linux") autoUpdateControl(home, receipt.root).finishInterruptedUpdate(receipt.lock?.pid);
			return {
				state: "restored",
				changed,
				...changed ? { reloadRequired: true } : {}
			};
		};
		if (matches(receipt.root, receipt.old)) return restored(false);
		if (receipt.schemaVersion === 2) {
			const stat = lstatSync(receipt.root);
			if (stat.isSymbolicLink() || stat.dev !== receipt.old.dev || stat.ino !== receipt.old.ino || !matches(receipt.backup, {
				...receipt.old,
				...receipt.backupIdentity
			})) fail$1("SETUP_UPGRADE_RECOVERY_CHANGED");
			const options = {
				plainFile: plainFile$1,
				physicalDirectory: physicalDirectory$1
			};
			const old = readSkillTree(receipt.backup, options);
			if (!/^[a-f0-9]{64}$/u.test(receipt.next?.digest)) fail$1("SETUP_UPGRADE_RECOVERY_INVALID");
			const manifest = path.join(directory, "restore-" + receipt.next.digest + ".json");
			const current = readSkillTree(receipt.root, options);
			let hashes;
			if (fileDigest(current) === receipt.next.digest) hashes = fileHashes(current);
			else if (matches(receipt.staged, receipt.next)) hashes = fileHashes(readSkillTree(receipt.staged, options));
			if (hashes) {
				const tmp = manifest + "." + randomUUID();
				try {
					writeFileSync(tmp, JSON.stringify(hashes), {
						flag: "wx",
						mode: 384
					});
					renameSync(tmp, manifest);
				} finally {
					rmSync(tmp, { force: true });
				}
			} else try {
				hashes = JSON.parse(plainFile$1(manifest, 2097152));
			} catch {
				fail$1("SETUP_UPGRADE_RECOVERY_CHANGED");
			}
			if (digest(hashes) !== receipt.next.digest) fail$1("SETUP_UPGRADE_RECOVERY_CHANGED");
			const allowed = new Map(hashes), existing = new Map(fileHashes(current));
			const prior = new Map(fileHashes(old));
			for (const name of /* @__PURE__ */ new Set([
				...existing.keys(),
				...allowed.keys(),
				...prior.keys()
			])) {
				const value = existing.get(name);
				if (value !== allowed.get(name) && value !== prior.get(name)) fail$1("SETUP_UPGRADE_RECOVERY_CHANGED");
			}
			publishFiles(receipt.root, current, old, physicalDirectory$1, checkpoint);
			if (!matches(receipt.root, receipt.old)) fail$1("SETUP_UPGRADE_RECOVERY_CHANGED");
			rmSync(manifest);
			return restored(true);
		}
		if (!matches(receipt.backup, receipt.old)) fail$1("SETUP_UPGRADE_RECOVERY_CHANGED");
		let current;
		try {
			current = lstatSync(receipt.root);
		} catch (error) {
			if (error.code !== "ENOENT") throw error;
		}
		if (current) {
			if (!matches(receipt.root, receipt.next)) fail$1("SETUP_UPGRADE_RECOVERY_CHANGED");
			renameSync(receipt.root, path.join(receipt.parent, ".jiguang-skill-recovered-new-" + randomUUID()));
		}
		renameSync(receipt.backup, receipt.root);
		return restored(true);
	} finally {
		try {
			release(lock, fd, identity);
		} finally {
			try {
				release(claim, claimFd, claimIdentity);
			} finally {
				leave?.();
			}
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
let direct$1 = false;
try {
	direct$1 = Boolean(process.argv[1]) && path.basename(process.argv[1]) === "runtime-upgrade.mjs" && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url;
} catch {}
if (direct$1) try {
	if (process.argv.length !== 4 || process.argv[2] !== "--recover") fail$1("SETUP_ARGUMENT_INVALID");
	const report = recoverSkillUpgrade(path.resolve(process.argv[3]));
	process.stdout.write(JSON.stringify(report) + "\n");
} catch (error) {
	process.stdout.write(JSON.stringify({
		state: "failed",
		code: /^SETUP_[A-Z_]+$/u.test(error.message) ? error.message : "SETUP_UPGRADE_RECOVERY_FAILED"
	}) + "\n");
	process.exitCode = 2;
}
// runtime.mjs
const json = (value) => JSON.stringify(value) + "\n";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const fail = (code) => {
	throw new Error(code);
};
const semver = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;
const maximumPackage = 33554432;
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
function readMetadata() {
	const filename = fileURLToPath(new URL("../reference/runtime-packages.json", import.meta.url));
	let bytes;
	try {
		bytes = plainFile(filename);
	} catch (error) {
		if (error.message !== "SETUP_FILE_CHANGED") throw error;
		bytes = plainFile(filename);
	}
	const value = JSON.parse(bytes.toString("utf8"));
	if (!record(value) || Object.keys(value).sort().join(",") !== "buildTarget,cliCommand,cliPackage,cliVersion,productVersion,publicInstallEnabled,registry,runtimeDirectory,schemaVersion" || value.schemaVersion !== 2 || !["release"].includes(value.buildTarget) || value.cliPackage !== "@jiguang_organization/cli" || value.cliCommand !== "jiguang-cli" || value.runtimeDirectory !== ".jiguang-cli" || !semver.test(value.cliVersion) || !semver.test(value.productVersion) || value.registry !== "https://registry.npmjs.org/" || typeof value.publicInstallEnabled !== "boolean") fail("SETUP_METADATA_INVALID");
	return value;
}
function packageAt(directory, name, version) {
	if (!physicalDirectory(path.dirname(directory))) return void 0;
	const manifestFile = path.join(directory, "package.json");
	if (!present(manifestFile)) return void 0;
	const manifestBytes = plainFile(manifestFile);
	const manifest = JSON.parse(manifestBytes.toString("utf8"));
	if (manifest.name !== name || manifest.type !== "module" || manifest.version !== version) return void 0;
	const entry = path.join(directory, "dist", name === "@jiguang_organization/product-jpush" ? "cli.js" : "index.js");
	const entryBytes = plainFile(entry, 2097152);
	const stat = lstatSync(entry);
	return {
		directory,
		entry,
		fingerprint: hash(json({
			entry,
			device: stat.dev,
			inode: stat.ino,
			modifiedAt: stat.mtimeMs,
			entryDigest: hash(entryBytes),
			manifestDigest: hash(manifestBytes)
		}))
	};
}
function installation(directory, metadata, home) {
	const cli = packageAt(directory, metadata.cliPackage, metadata.cliVersion);
	if (!cli) return void 0;
	const marker = `${path.sep}node_modules${path.sep}`;
	const index = directory.lastIndexOf(marker);
	if (index < 0) return void 0;
	const modules = directory.slice(0, index + marker.length - 1);
	const roots = [path.join(home, ".jiguang-cli", "data", "products", "node_modules"), modules];
	for (const root of roots) {
		const candidate = path.join(root, "@jiguang_organization/product-jpush");
		if (!present(candidate)) continue;
		const product = packageAt(candidate, "@jiguang_organization/product-jpush", metadata.productVersion);
		return product ? {
			directory: cli.directory,
			productDirectory: product.directory,
			entry: cli.entry,
			fingerprint: hash(json([cli.fingerprint, product.fingerprint]))
		} : void 0;
	}
}
function existingDirectories(environment, metadata) {
	const result = [];
	for (const directory of (environment.PATH ?? "").split(path.delimiter).filter(Boolean)) {
		if (!path.isAbsolute(directory)) continue;
		if (process.platform === "win32") try {
			if (!present(path.join(directory, metadata.cliCommand + ".cmd"))) continue;
			const full = path.resolve(directory);
			const chain = [];
			for (let cursor = full; cursor !== path.dirname(cursor); cursor = path.dirname(cursor)) chain.push(cursor);
			if (chain.some((component) => {
				const stat = lstatSync(component);
				return stat.isSymbolicLink() || !stat.isDirectory();
			})) continue;
			const canonical = realpathSync.native(full);
			result.push(path.join(canonical, "node_modules", metadata.cliPackage));
		} catch {}
		else {
			const executable = path.join(directory, metadata.cliCommand);
			if (!present(executable)) continue;
			try {
				const entry = realpathSync(executable);
				if (path.basename(entry) === "index.js" && path.basename(path.dirname(entry)) === "dist") result.push(path.dirname(path.dirname(entry)));
			} catch {}
		}
	}
	return [...new Set(result)];
}
function releaseBundle(directory, metadata) {
	const root = path.resolve(directory);
	if (realpathSync(root) !== root || !lstatSync(root).isDirectory()) fail("SETUP_BUNDLE_UNSAFE");
	const manifestFile = path.join(root, "release-manifest.json");
	if (!present(manifestFile)) fail("SETUP_BUNDLE_MANIFEST_MISSING");
	const manifestBytes = plainFile(manifestFile, 1048576);
	const manifest = JSON.parse(manifestBytes.toString("utf8"));
	if (![2, 3].includes(manifest.schemaVersion) || manifest.version !== metadata.cliVersion || manifest.buildTarget !== void 0 && ![
		"release",
		"debug",
		"development"
	].includes(manifest.buildTarget) || !Array.isArray(manifest.packages)) fail("SETUP_BUNDLE_INVALID");
	const files = [metadata.cliPackage, "@jiguang_organization/product-jpush"].map((name, index) => {
		const matches = manifest.packages.filter((item) => item.name === name);
		if (matches.length !== 1) fail("SETUP_BUNDLE_INVALID");
		const item = matches[0], version = index === 0 ? metadata.cliVersion : metadata.productVersion;
		const expected = name.replace(/^@/u, "").replaceAll("/", "-") + "-" + version + ".tgz";
		if (item.version !== version || item.filename !== expected || !Number.isSafeInteger(item.size) || item.size < 1 || item.size > maximumPackage || !/^[a-f0-9]{64}$/u.test(item.sha256)) fail("SETUP_BUNDLE_INVALID");
		const bytes = plainFile(path.join(root, "packages", expected), maximumPackage);
		if (bytes.length !== item.size || hash(bytes) !== item.sha256) fail("SETUP_BUNDLE_DIGEST_INVALID");
		return {
			name,
			version,
			filename: expected,
			sha256: item.sha256,
			bytes
		};
	});
	return {
		root,
		manifestDigest: hash(manifestBytes),
		files,
		buildTarget: manifest.buildTarget ?? "release",
		activateBundledSkills: manifest.buildTarget === "release" && manifest.checksumScope === "cli-archive"
	};
}
function npmIdentity(filename) {
	const entry = plainFile(filename), manifest = plainFile(path.join(path.dirname(filename), "..", "package.json"));
	const parsed = JSON.parse(manifest.toString("utf8"));
	if (parsed.name !== "npm" || !semver.test(parsed.version)) fail("NPM_UNAVAILABLE");
	return {
		version: parsed.version,
		digest: hash(json({
			entry: hash(entry),
			manifest: hash(manifest)
		}))
	};
}
/** 只复用已知无业务写入的调用。诊断本身始终报告当前健康状态。 */
function reuseHealth(args) {
	if (args[0] === "schema" || args[0] === "--version") return true;
	if (args[0] !== "jpush") return false;
	return [
		"apps list",
		"apps get",
		"stats get",
		"docs read",
		"docs search",
		"knowledge status",
		"knowledge search"
	].includes(args.slice(1, 3).join(" "));
}
/** 只有严格解析为本地查询的命令可在无法发布读者锁时退回私有版本。 */
function offlineKnowledge(args) {
	const [product, family, command, ...flags] = args;
	if (product !== "jpush" || family !== "knowledge" || !["search", "status"].includes(command)) return false;
	const common = {
		config: { type: "string" },
		"cache-dir": { type: "string" },
		json: { type: "boolean" }
	};
	const options = command === "status" ? common : {
		...common,
		query: { type: "string" },
		platform: { type: "string" },
		category: { type: "string" },
		mode: { type: "string" },
		"rule-id": { type: "string" },
		limit: { type: "string" }
	};
	try {
		const pretty = flags.at(-2) === "--json" && flags.at(-1) === "--pretty";
		const { values, tokens } = parseArgs({
			args: pretty ? flags.slice(0, -1) : flags,
			options,
			tokens: true
		});
		return command === "status" || values.mode === "local" && tokens.filter((token) => token.kind === "option" && token.name === "mode").length === 1;
	} catch {
		return false;
	}
}
function skipUpdateReminder(args) {
	if (args.includes("--confirm") || args.includes("--offline")) return true;
	const [command, action, leaf] = args;
	if (command === "auth" && action === "login" && ["complete", "status"].includes(leaf)) return true;
	if (command === "skills" && action === "trace") return true;
	if (command !== "jpush") return false;
	if ([
		"push",
		"doctor",
		"project",
		"integration"
	].includes(action) || action === "knowledge" && leaf === "status") return true;
	return action === "knowledge" && leaf === "search" && args.some((word, index) => word === "--mode=local" || word === "--mode" && args[index + 1] === "local");
}
function capture(entry, args, environment, cwd, timeout = 12e4, executable = process.execPath) {
	const child = spawnSync(executable, [entry, ...args], {
		encoding: "utf8",
		env: environment,
		cwd,
		shell: false,
		timeout,
		maxBuffer: 2097152,
		stdio: [
			"ignore",
			"pipe",
			"pipe"
		]
	});
	return {
		status: child.status,
		stdout: child.stdout ?? "",
		errorCode: child.error?.code,
		signal: child.signal
	};
}
function managedIdentity(managedRoot, metadata, location) {
	function ownedVersion(version) {
		if (typeof version !== "string" || !semver.test(version)) return false;
		const directory = path.join(managedRoot, version);
		try {
			if (!physicalDirectory(directory)) return false;
			const receipt = JSON.parse(plainFile(path.join(directory, ".jiguang-package.json"), 1048576));
			return receipt.schemaVersion === 1 && receipt.manifest?.id === "jiguang-skill" && receipt.manifest?.kind === "skill" && receipt.manifest?.version === version && receipt.sourceDigest === hash("npm:" + metadata.cliPackage + "@" + version);
		} catch {
			return false;
		}
	}
	function managedPointer() {
		try {
			if (realpathSync(location) !== path.join(managedRoot, metadata.cliVersion) || !ownedVersion(metadata.cliVersion)) return;
			const pointer = JSON.parse(plainFile(path.join(managedRoot, "current.json"), 1024));
			if (pointer.schemaVersion === 1 && [pointer.current, pointer.previous].includes(metadata.cliVersion) && typeof pointer.current === "string" && semver.test(pointer.current)) return pointer;
		} catch {}
	}
	return {
		ownedVersion,
		pointer: managedPointer()
	};
}
function enteredManagedAlias(entry) {
	const root = path.join(homedir(), ".jiguang-cli", "skills", "jiguang-skill");
	const directory = path.dirname(path.dirname(entry)), current = path.join(root, "current");
	if (entry !== path.join(directory, "scripts", "runtime.mjs")) return false;
	if (directory !== current && path.toNamespacedPath(path.resolve(path.dirname(directory), readlinkSync(directory))) !== path.toNamespacedPath(current)) return false;
	const metadata = readMetadata(), location = fileURLToPath(new URL("../", import.meta.url));
	const { ownedVersion, pointer } = managedIdentity(root, metadata, path.resolve(location));
	return Boolean(pointer && pointer.previous === metadata.cliVersion && ownedVersion(pointer.current) && realpathSync(entry) === path.join(root, pointer.current, "scripts", "runtime.mjs"));
}
/** 全局双包安装复用既有私有运行时；缺失时只准备同一正式制品。 */
async function prepareInstalledPrivateRuntime(seals) {
	const home = homedir();
	const verifyPrivate = (found) => {
		for (const [directory, digest] of [[found.directory, seals.cli], [found.productDirectory, seals.jpush]]) {
			verifyReleasePackage(directory);
			if (JSON.parse(plainFile(path.join(directory, "package.json")).toString("utf8")).jiguangUpdateDigest !== digest) fail("SETUP_RUNTIME_CONTENT_CONFLICT");
		}
	};
	const useNode = (node) => runtime({
		home,
		node,
		candidates: () => [],
		verifyPrivate
	});
	const cached = cachedRuntimeNode(home);
	let local = cached;
	if (!local) try {
		local = trustedNodeExecutable(realpathSync(process.execPath));
	} catch (error) {
		if (!["SETUP_NODE_UNTRUSTED", "SETUP_PERMISSION_INVALID"].includes(error.message)) throw error;
	}
	let service, planned;
	if (local) {
		service = useNode(local);
		try {
			planned = service.check();
		} catch (error) {
			if (cached || error.message !== "NPM_UNAVAILABLE") throw error;
		}
	}
	if (!planned) {
		service = useNode(await prepareRuntimeNode(home));
		planned = service.check();
	}
	const checked = planned.state === "needs-install" && planned.plan.source === "public-npm" ? service.install(planned.approvalHash) : planned;
	if (checked.state !== "ready" || checked.route !== "private") fail(checked.code ?? "SETUP_PRIVATE_RUNTIME_REQUIRED");
}
/** 依赖注入只供隔离测试，命令行不能指定执行器或安装目标。 */
function runtime(options = {}) {
	const home = path.resolve(options.home ?? homedir()), environment = options.environment ?? process.env;
	const metadata = options.metadata ?? readMetadata();
	const skillRoot = options.skillDirectory ?? fileURLToPath(new URL("../", import.meta.url));
	const managedRoot = path.join(home, ".jiguang-cli", "skills", "jiguang-skill");
	const location = path.resolve(skillRoot);
	const { ownedVersion, pointer } = managedIdentity(managedRoot, metadata, location);
	const node = options.node ?? (pointer ? cachedRuntimeNode(home) : void 0) ?? process.execPath;
	const nodeVersion = runtimeNodeVersion(home, node);
	const execute = options.execute ?? ((entry, args, env, cwd, timeout) => capture(entry, args, env, cwd, timeout, node));
	const resolveNpm = options.resolveNpm ?? (() => resolveNpmCli(node));
	const candidates = options.candidates ?? (() => existingDirectories(environment, metadata));
	const root = path.join(home, metadata.runtimeDirectory, "data", "skill-runtime");
	const identity = `${metadata.cliVersion}-${process.platform}-${process.arch}`;
	const destination = path.join(root, identity);
	const healthFile = path.join(root, ".runtime-health.json");
	const sourceFile = options.sourceFile ?? fileURLToPath(new URL("../reference/source-info.json", import.meta.url));
	function userProductConflict() {
		const directory = path.join(home, ".jiguang-cli", "data", "products", "node_modules", "@jiguang_organization", "product-jpush");
		if (!present(directory)) return false;
		try {
			return !packageAt(directory, "@jiguang_organization/product-jpush", metadata.productVersion);
		} catch {
			return true;
		}
	}
	const profiles = /* @__PURE__ */ new Map(), buildTargets = /* @__PURE__ */ new Map();
	const environmentOf = (entry) => profiles.get(entry);
	const launchEnvironment = (readOnly = false) => ({
		...environment,
		JIGUANG_SKILL_PRIVATE_PRODUCT: readOnly ? "1" : "0"
	});
	const boundEnvironment = (entry, readOnly = false) => ({
		...launchEnvironment(readOnly),
		JIGUANG_CLI_ENVIRONMENT: environmentOf(entry)
	});
	function activeHost(directory, version) {
		if (!physicalDirectory(directory)) return;
		const pkg = JSON.parse(plainFile(path.join(directory, "package.json")).toString("utf8"));
		if (pkg.name !== metadata.cliPackage || pkg.exports?.["./runtime-generation"]?.default !== "./dist/distribution/generation.js") return;
		const physical = packageAt(directory, metadata.cliPackage, pkg.version);
		if (!physical) return;
		const base = path.join(home, ".jiguang-cli", "data", "cli-generations", hash(directory));
		if (!present(path.join(base, "active.json"))) return;
		verifyReleasePackage(directory);
		const probe = execute(physical.entry, ["__active-generation", "--json"], {
			...environment,
			JIGUANG_NO_UPDATE_CHECK: "1"
		});
		if (probe.status !== 0) return;
		const slot = JSON.parse(probe.stdout);
		if (!slot || slot.version !== version || typeof slot.root !== "string" || path.dirname(slot.root) !== base || !/^[a-f0-9-]{36}$/u.test(path.basename(slot.root)) || !physicalDirectory(slot.root, false, true)) return;
		const location = path.join(slot.root, "node_modules", metadata.cliPackage);
		verifyReleasePackage(location);
		return {
			directory: location,
			launcher: physical.entry
		};
	}
	function verified(found, route, warm, readOnly = false) {
		const { fingerprint, ...installed } = found;
		const warnings = doctor(found.entry, warm ? fingerprint : void 0, found.prefix, readOnly);
		return {
			...installed,
			route,
			buildTarget: buildTargets.get(found.entry),
			environment: environmentOf(found.entry),
			warnings
		};
	}
	function selected(warm = false, rejections = []) {
		if (userProductConflict()) fail("SETUP_PRODUCT_CONFLICT");
		for (const directory of candidates()) try {
			const active = activeHost(directory, metadata.cliVersion);
			const found = installation(active?.directory ?? directory, metadata, home);
			if (found) {
				const globalLauncher = process.platform === "win32" ? present(path.resolve(directory, "../../../jiguang-cli.cmd")) : path.basename(path.resolve(directory, "../../..")) === "lib";
				const pkg = !active && globalLauncher ? JSON.parse(plainFile(path.join(directory, "package.json"))) : void 0;
				const prefix = pkg?.jiguangManagedDispatch === 1 && pkg.exports?.["./runtime-generation"]?.default === "./dist/distribution/generation.js" ? ["__pinned-skill", metadata.cliVersion] : void 0;
				return verified({
					...found,
					launcher: active?.launcher ?? found.entry,
					...prefix ? { prefix } : {}
				}, "existing", warm);
			}
		} catch (error) {
			if (/^SETUP_ENVIRONMENT_/u.test(error.message)) throw error;
			if (error.message === "SETUP_PERMISSION_INVALID" && error.permission && !rejections.length) {
				error.permission.source = "existing-cli";
				rejections.push(error);
			}
		}
		return privateRuntime(warm);
	}
	function privateRuntime(warm, readOnly = false) {
		if (!present(destination)) return void 0;
		if (!physicalDirectory(destination)) return void 0;
		const receipt = JSON.parse(plainFile(path.join(destination, "runtime-receipt.json")).toString("utf8"));
		if (receipt.schemaVersion !== 1 || receipt.cliVersion !== metadata.cliVersion || receipt.productVersion !== metadata.productVersion || receipt.platform !== process.platform || receipt.arch !== process.arch) fail("SETUP_RECEIPT_INVALID");
		const found = installation(path.join(destination, "node_modules", metadata.cliPackage), metadata, home);
		if (!found) fail("SETUP_RUNTIME_INVALID");
		options.verifyPrivate?.(found);
		if (readOnly) {
			if (found.productDirectory !== path.join(destination, "node_modules", "@jiguang_organization/product-jpush")) return void 0;
			verifyReleasePackage(found.directory);
			verifyReleasePackage(found.productDirectory);
		}
		return {
			...verified(found, "private", warm, readOnly),
			installSource: receipt.source
		};
	}
	function inspect(bundleDirectory, includeWarnings = false) {
		const match = /^v(\d+)\.(\d+)\.(\d+)$/u.exec(nodeVersion);
		if (!match || Number(match[1]) < 20 || Number(match[1]) === 20 && Number(match[2]) < 19) fail("SETUP_NODE_UNSUPPORTED");
		physicalDirectory(home);
		if (userProductConflict()) return {
			state: "blocked",
			code: "SETUP_PRODUCT_CONFLICT",
			next: "review-existing-product-before-install"
		};
		const rejections = [];
		const found = selected(false, rejections);
		if (found) return {
			state: "ready",
			route: found.route,
			cliVersion: metadata.cliVersion,
			productVersion: metadata.productVersion,
			buildTarget: found.buildTarget,
			environment: found.environment,
			login: "not-checked",
			...includeWarnings ? { warnings: found.warnings } : {}
		};
		if (present(destination)) fail("SETUP_RUNTIME_INVALID");
		let npmState;
		try {
			npmState = npmIdentity(resolveNpm());
		} catch (error) {
			throw error.message === "NPM_UNAVAILABLE" ? rejections[0] ?? error : error;
		}
		const permission = rejections[0]?.permission;
		const bundle = bundleDirectory ? releaseBundle(bundleDirectory, metadata) : void 0;
		if (!bundle && !metadata.publicInstallEnabled) return {
			state: "blocked",
			code: "SETUP_PUBLIC_RUNTIME_UNAVAILABLE",
			next: "provide-verified-local-release",
			cliVersion: metadata.cliVersion,
			productVersion: metadata.productVersion
		};
		const plan = {
			schemaVersion: 1,
			buildTarget: bundle?.buildTarget ?? metadata.buildTarget,
			action: "install-private-runtime",
			cliVersion: metadata.cliVersion,
			productVersion: metadata.productVersion,
			platform: process.platform,
			arch: process.arch,
			node: nodeVersion,
			npmVersion: npmState.version,
			npmDigest: npmState.digest,
			source: bundle ? "local-release" : "public-npm",
			...bundle?.activateBundledSkills ? { managedSkills: "activate-bundled" } : {},
			...bundle ? {
				bundleDigest: bundle.manifestDigest,
				packages: bundle.files.map(({ name, version, sha256 }) => ({
					name,
					version,
					sha256
				}))
			} : {
				registry: metadata.registry,
				packages: [metadata.cliPackage, "@jiguang_organization/product-jpush"].map((name, index) => ({
					name,
					version: index === 0 ? metadata.cliVersion : metadata.productVersion
				}))
			},
			target: "user-private-runtime",
			targetBinding: hash(json({
				home,
				device: lstatSync(home).dev,
				inode: lstatSync(home).ino
			})),
			lifecycleScripts: false,
			globalChanges: false,
			login: false
		};
		return {
			state: "needs-install",
			plan,
			approvalHash: hash(json(plan)),
			...permission ? { permission } : {}
		};
	}
	function healthKey(fingerprint, profile) {
		if (!fingerprint) return void 0;
		try {
			const owner = lstatSync(home);
			return hash(json({
				fingerprint,
				profile,
				home,
				device: owner.dev,
				inode: owner.ino,
				node: nodeVersion,
				executable: realpathSync(node),
				cli: metadata.cliVersion,
				product: metadata.productVersion
			}));
		} catch {
			return;
		}
	}
	function recentHealth(key) {
		if (!key) return false;
		try {
			if (!physicalDirectory(root, false, true)) return false;
			const cache = JSON.parse(plainFile(healthFile, 512).toString("utf8"));
			const now = Date.now();
			return cache.schemaVersion === 1 && cache.key === key && Number.isSafeInteger(cache.at) && cache.at <= now && now - cache.at < 6e4;
		} catch {
			return false;
		}
	}
	function rememberHealth(key) {
		if (!key) return;
		let temporary;
		try {
			physicalDirectory(root, true, true);
			temporary = path.join(root, `.health-${randomUUID()}.tmp`);
			writeFileSync(temporary, json({
				schemaVersion: 1,
				key,
				at: Date.now()
			}), {
				mode: 384,
				flag: "wx"
			});
			renameSync(temporary, healthFile);
		} catch {} finally {
			if (temporary) try {
				rmSync(temporary, { force: true });
			} catch {}
		}
	}
	function doctor(entry, fingerprint, prefix = [], readOnly = false) {
		const info = execute(entry, [
			...prefix,
			"config",
			"show",
			"--json"
		], launchEnvironment(readOnly));
		let profile;
		try {
			profile = JSON.parse(info.stdout).data;
		} catch {
			fail("SETUP_ENVIRONMENT_UNVERIFIED");
		}
		if (info.status !== 0 || !profile || profile.configurationError || !(profile.environment === "pro" || profile.buildTarget === "debug" && profile.profileSource === "external" && profile.profileVerified === true) || ![
			"release",
			"debug",
			"development"
		].includes(profile.buildTarget)) fail("SETUP_ENVIRONMENT_MISMATCH");
		profiles.set(entry, profile.environment);
		buildTargets.set(entry, profile.buildTarget);
		const key = healthKey(fingerprint, profile);
		if (recentHealth(key)) return [];
		const result = execute(entry, [
			...prefix,
			"doctor",
			"--json"
		], boundEnvironment(entry, readOnly));
		let payload;
		try {
			payload = JSON.parse(result.stdout);
		} catch {
			fail("SETUP_VERIFY_FAILED");
		}
		const checks = payload.data?.checks;
		if (![
			0,
			2,
			3
		].includes(result.status) || !Array.isArray(checks) || !checks.some((check) => check.id === "product:jpush" && check.state === "passed") || checks.some((check) => ["node", "product:jpush"].includes(check.id) && check.state === "failed")) fail("SETUP_VERIFY_FAILED");
		if (!readOnly) rememberHealth(key);
		return checks.filter((check) => !check.id.startsWith("skill:") && !check.id.startsWith("agent:") && check.state !== "passed").map(({ id, state, code }) => ({
			id,
			state,
			code
		}));
	}
	function install(approvalHash, bundleDirectory) {
		const report = inspect(bundleDirectory, true);
		if (report.state === "ready") return {
			...report,
			changed: false
		};
		if (report.state !== "needs-install") return report;
		if (typeof approvalHash !== "string" || approvalHash !== report.approvalHash) fail("SETUP_APPROVAL_REQUIRED");
		const bundle = bundleDirectory ? releaseBundle(bundleDirectory, metadata) : void 0;
		physicalDirectory(home);
		if (bundle && bundle.manifestDigest !== report.plan.bundleDigest) fail("SETUP_PLAN_CHANGED");
		physicalDirectory(root, true, true);
		const lock = path.join(root, ".install.lock");
		let fd;
		try {
			fd = openSync(lock, "wx", 384);
		} catch {
			fail("SETUP_BUSY");
		}
		const rootIdentity = lstatSync(root), lockIdentity = fstatSync(fd);
		const rootUnchanged = () => {
			try {
				const current = lstatSync(root);
				return !current.isSymbolicLink() && realpathSync(root) === root && current.dev === rootIdentity.dev && current.ino === rootIdentity.ino;
			} catch {
				return false;
			}
		};
		const staging = path.join(root, `.staging-${randomUUID()}`);
		let stagingIdentity;
		const ownStaging = () => {
			try {
				const current = lstatSync(staging);
				return stagingIdentity && !current.isSymbolicLink() && current.isDirectory() && current.dev === stagingIdentity.dev && current.ino === stagingIdentity.ino;
			} catch {
				return false;
			}
		};
		try {
			writeFileSync(fd, json({
				pid: process.pid,
				createdAt: (/* @__PURE__ */ new Date()).toISOString()
			}));
			if (present(destination)) fail("SETUP_RUNTIME_EXISTS");
			mkdirSync(staging, { mode: 448 });
			stagingIdentity = lstatSync(staging);
			const requested = [];
			if (bundle) {
				const packages = path.join(staging, ".packages");
				mkdirSync(packages, { mode: 448 });
				for (const file of bundle.files) {
					const filename = path.join(packages, file.filename);
					writeFileSync(filename, file.bytes, {
						mode: 384,
						flag: "wx"
					});
					requested.push(filename);
				}
			} else for (const item of report.plan.packages) requested.push(item.name + "@" + item.version);
			const npm = resolveNpm();
			if (npmIdentity(npm).digest !== report.plan.npmDigest) fail("SETUP_PLAN_CHANGED");
			const result = execute(npm, [
				"install",
				"--json",
				"--prefix",
				staging,
				"--ignore-scripts",
				"--no-audit",
				"--no-fund",
				"--save-exact",
				"--registry=" + metadata.registry,
				"--@jiguang_organization:registry=" + metadata.registry,
				...requested
			], {
				...environment,
				npm_config_global: "false",
				npm_config_location: "project"
			}, staging);
			if (!rootUnchanged() || !ownStaging()) fail("SETUP_PATH_CHANGED");
			if (result.status !== 0) {
				let code;
				try {
					code = JSON.parse(result.stdout).error?.code;
				} catch {}
				if (!bundle && (result.errorCode === "ETIMEDOUT" || temporaryNpmDownload(result.stdout))) fail("SETUP_DOWNLOAD_UNAVAILABLE");
				fail(!bundle && ["E404", "ETARGET"].includes(code) ? "SETUP_PUBLIC_PACKAGE_NOT_FOUND" : "SETUP_INSTALL_FAILED");
			}
			const found = installation(path.join(staging, "node_modules", metadata.cliPackage), metadata, home);
			if (!found) fail("SETUP_VERIFY_FAILED");
			options.verifyPrivate?.(found);
			const warnings = doctor(found.entry);
			if (buildTargets.get(found.entry) !== report.plan.buildTarget) fail("SETUP_ENVIRONMENT_MISMATCH");
			writeFileSync(path.join(staging, "runtime-receipt.json"), json({
				schemaVersion: 1,
				cliVersion: metadata.cliVersion,
				productVersion: metadata.productVersion,
				platform: process.platform,
				arch: process.arch,
				source: report.plan.source,
				approvalHash
			}), {
				mode: 384,
				flag: "wx"
			});
			const activate = report.plan.managedSkills === "activate-bundled";
			if (activate) {
				if (found.productDirectory !== path.join(staging, "node_modules", "@jiguang_organization/product-jpush")) fail("SETUP_PRODUCT_CONFLICT");
				verifyReleasePackage(found.directory);
				verifyReleasePackage(found.productDirectory);
			}
			if (activate) plainFile(path.join(found.directory, "dist", "bootstrap.js"));
			rmSync(path.join(staging, ".packages"), {
				recursive: true,
				force: true
			});
			if (!rootUnchanged() || !ownStaging() || present(destination)) fail("SETUP_PATH_CHANGED");
			renameSync(staging, destination);
			if (activate) {
				const bootstrap = path.join(destination, path.relative(staging, found.directory), "dist", "bootstrap.js");
				const result = execute(bootstrap, ["--private-bundled-skills"], boundEnvironment(found.entry));
				if (result.status !== 0) {
					if (result.status === null || result.stdout.trim() === "SKILL_PRIVATE_RESTORE_FAILED") fail("SETUP_SKILL_RESTORE_FAILED");
					const current = lstatSync(destination);
					if (!rootUnchanged() || current.isSymbolicLink() || current.dev !== stagingIdentity.dev || current.ino !== stagingIdentity.ino || present(staging)) fail("SETUP_PATH_CHANGED");
					renameSync(destination, staging);
					fail("SETUP_SKILL_ACTIVATION_FAILED");
				}
			}
			return {
				state: "ready",
				route: "private",
				cliVersion: metadata.cliVersion,
				productVersion: metadata.productVersion,
				changed: true,
				buildTarget: buildTargets.get(found.entry),
				environment: environmentOf(found.entry),
				login: "not-checked",
				warnings
			};
		} finally {
			if (rootUnchanged()) {
				if (ownStaging()) rmSync(staging, {
					recursive: true,
					force: true
				});
				try {
					const current = lstatSync(lock);
					if (current.dev === lockIdentity.dev && current.ino === lockIdentity.ino && !current.isSymbolicLink()) rmSync(lock);
				} catch {}
			}
			closeSync(fd);
		}
	}
	function coordinate(entry, agentOverride) {
		const filename = sourceFile;
		if (!present(filename)) return { state: "not-required" };
		try {
			const descriptor = JSON.parse(plainFile(filename).toString("utf8"));
			const agent = agentOverride ?? options.agent ?? (environment.CODEX_THREAD_ID ? "codex" : environment.CLAUDECODE === "1" ? "claude" : descriptor.agent);
			if (typeof agent !== "string" || !agent) return {
				state: "manual-required",
				code: "SKILL_SOURCE_AGENT_UNKNOWN"
			};
			if (!["standalone", "marketplace"].includes(descriptor.distribution) || descriptor.skill !== "jiguang-skill") return {
				state: "manual-required",
				code: "SKILL_SOURCE_INVALID"
			};
			const capability = execute(entry, [
				"schema",
				"skills sources register",
				"--json"
			], boundEnvironment(entry));
			const schema = JSON.parse(capability.stdout);
			if (capability.status !== 0 || schema.data?.path !== "skills sources register") return {
				state: "manual-required",
				code: "SKILL_SOURCE_HOST_UNSUPPORTED"
			};
			const result = execute(entry, [
				"skills",
				"sources",
				"register",
				"jiguang-skill",
				"--agent",
				agent,
				"--path",
				realpathSync(path.dirname(path.dirname(filename))),
				"--json"
			], boundEnvironment(entry));
			return JSON.parse(result.stdout).data ?? {
				state: "manual-required",
				code: "SKILL_SOURCE_FAILED"
			};
		} catch {
			return {
				state: "manual-required",
				code: "SKILL_SOURCE_FAILED"
			};
		}
	}
	const fallbackHistory = (revision) => {
		const history = [];
		for (const version of [pointer.current, pointer.previous]) {
			if (!ownedVersion(version)) continue;
			const last = autoUpdateControl(home, path.join(managedRoot, version)).status().lastRun;
			if (last?.revision !== revision || last.current !== version || !Number.isFinite(last.at)) continue;
			if (version !== pointer.current && (last.state !== "updated" || (last.target ?? last.targetVersion) !== pointer.current)) continue;
			history.push(last);
		}
		return history.sort((a, b) => b.at - a.at)[0];
	};
	const control = autoUpdateControl(home, pointer ? managedRoot : location, pointer ? fallbackHistory : void 0, node);
	function retainedHost() {
		if (!pointer) return;
		for (const directory of candidates()) try {
			const pkg = JSON.parse(plainFile(path.join(directory, "package.json")));
			if (pkg.name !== metadata.cliPackage || pkg.jiguangManagedDispatch !== 1 || pkg.exports?.["./runtime-generation"]?.default !== "./dist/distribution/generation.js") continue;
			const launcher = packageAt(directory, metadata.cliPackage, pkg.version);
			if (!launcher) continue;
			verifyReleasePackage(directory);
			const probe = execute(launcher.entry, [
				"__managed-generation",
				metadata.cliVersion,
				"--json"
			], {
				...environment,
				JIGUANG_NO_UPDATE_CHECK: "1"
			});
			if (probe.status !== 0) continue;
			const target = JSON.parse(probe.stdout);
			if (!target || ![metadata.cliVersion, pointer.previous].includes(target.version) || !ownedVersion(target.version)) continue;
			if (pointer.current !== metadata.cliVersion && target.version !== metadata.cliVersion) continue;
			const base = path.join(home, ".jiguang-cli", "data", "cli-generations", hash(directory));
			if (target.directory !== directory) {
				const slot = path.dirname(path.dirname(path.dirname(target.directory)));
				if (path.dirname(slot) !== base || !/^[0-9a-f-]{36}$/u.test(path.basename(slot)) || target.directory !== path.join(slot, "node_modules", metadata.cliPackage) || !physicalDirectory(slot, false, true)) continue;
			}
			const found = installation(target.directory, {
				...metadata,
				cliVersion: target.version,
				productVersion: target.version
			}, home);
			if (!found) continue;
			verifyReleasePackage(found.directory);
			verifyReleasePackage(found.productDirectory);
			const prefix = target.directory === directory ? ["__pinned-skill", target.version] : [];
			doctor(found.entry, void 0, prefix);
			return {
				...found,
				prefix
			};
		} catch {}
	}
	const currentWrapper = (expected = metadata.cliVersion) => !pointer || managedIdentity(managedRoot, metadata, location).pointer?.current === expected;
	const updater = createSkillUpgrade({
		home,
		metadata,
		skillRoot,
		currentWrapper,
		activity: control,
		updateControl: control,
		activeHost,
		selected,
		execute,
		environment,
		plainFile,
		physicalDirectory,
		now: options.now,
		checkpoint: options.upgradeCheckpoint,
		prepare: (target) => {
			const next = runtime({
				...options,
				home,
				environment,
				metadata: {
					...metadata,
					cliVersion: target,
					productVersion: target
				},
				candidates: () => []
			});
			const plan = next.check();
			if (plan.state === "needs-install") next.install(plan.approvalHash);
			else if (plan.state !== "ready") fail("SETUP_UPGRADE_PREPARATION_FAILED");
			const found = next.locate();
			if (!found) fail("SETUP_UPGRADE_VERIFY_FAILED");
			return found;
		}
	});
	async function run(args, agent) {
		if (!Array.isArray(args) || args.length === 0 || args.some((arg) => typeof arg !== "string" || arg.includes("\0"))) fail("SETUP_ARGUMENT_INVALID");
		const inspection = [
			"config",
			"doctor",
			"cache",
			"storage",
			"schema",
			"auto-update",
			"upgrade",
			"--version",
			"--help",
			"-h"
		].includes(args[0]) || args.includes("--help") || args.includes("-h") || args[0] === "auth" && args[1] === "login" && args[2] === "status" || args[0] === "skills" && args[1] === "sources";
		let leave, readonlyRuntime, code;
		try {
			leave = await control.enterBusiness({ immutable: Boolean(pointer) });
		} catch (error) {
			if (error.message !== "SETUP_STATE_NOT_WRITABLE" || !offlineKnowledge(args)) throw error;
			readonlyRuntime = privateRuntime(true, true);
			if (!readonlyRuntime) throw error;
		}
		try {
			const warm = !readonlyRuntime && reuseHealth(args) && (inspection || !present(sourceFile));
			const rejections = [];
			const found = readonlyRuntime ?? (pointer?.previous === metadata.cliVersion ? retainedHost() ?? selected(warm, rejections) : selected(warm, rejections) ?? retainedHost());
			if (!found) throw rejections[0] ?? /* @__PURE__ */ new Error("SETUP_NOT_READY");
			const source = inspection || readonlyRuntime ? { state: "not-required" } : coordinate(found.entry, agent);
			if (source.state === "manual-required") process.stderr.write("jiguang-skill: " + (/^SKILL_SOURCE_[A-Z_]+$/u.test(source.code) ? source.code : "SKILL_SOURCE_FAILED") + "\n");
			if (source.restartRequired) process.stderr.write("jiguang-skill: SKILL_SOURCE_RELOAD_REQUIRED\n");
			code = await new Promise((resolve) => {
				const child = spawn(node, [
					found.entry,
					...found.prefix ?? [],
					...args
				], {
					env: {
						...boundEnvironment(found.entry, Boolean(readonlyRuntime)),
						JIGUANG_NO_UPDATE_CHECK: "1"
					},
					stdio: "inherit",
					shell: false
				});
				const interrupt = () => child.kill("SIGINT"), terminate = () => child.kill("SIGTERM");
				process.on("SIGINT", interrupt);
				process.on("SIGTERM", terminate);
				const finish = (code) => {
					process.removeListener("SIGINT", interrupt);
					process.removeListener("SIGTERM", terminate);
					resolve(code);
				};
				child.once("error", () => finish(1));
				child.once("exit", (code, signal) => {
					finish(typeof code === "number" ? code : signal === "SIGINT" ? 130 : signal === "SIGTERM" ? 143 : 1);
				});
			});
		} finally {
			try {
				leave?.();
			} catch {}
		}
		if (code === 0 && !readonlyRuntime && args[0] === "jpush" && !inspection && !skipUpdateReminder(args) && currentWrapper()) try {
			(options.scheduleUpdate ?? control.schedule)(fileURLToPath(import.meta.url), ["__background-update"], {
				...environment,
				HOME: home,
				USERPROFILE: home
			});
		} catch {}
		return code;
	}
	return {
		check: inspect,
		install,
		run,
		autoUpdate: updater.autoUpdate,
		upgradeCheck: updater.check,
		upgrade: updater.upgrade,
		deferUpgrade: updater.defer,
		locate: selected
	};
}
function main(argv, service = runtime()) {
	const action = argv[0];
	if (action === "run") {
		if (argv[1] === "--") return service.run(argv.slice(2));
		if (argv[1] === "--agent" && argv[2] && argv[3] === "--") return service.run(argv.slice(4), argv[2]);
		fail("SETUP_ARGUMENT_INVALID");
	}
	if (action === "__background-update") {
		if (argv.length !== 2 || typeof argv[1] !== "string" || !/^(?:default|[a-f0-9-]{36})$/u.test(argv[1])) fail("SETUP_ARGUMENT_INVALID");
		service.autoUpdate("run", true, void 0, {
			background: true,
			revision: argv[1]
		});
		return 0;
	}
	if (action === "auto-update") {
		if (argv.length !== 2 || ![
			"enable",
			"disable",
			"run",
			"status"
		].includes(argv[1])) fail("SETUP_ARGUMENT_INVALID");
		let retry;
		if (argv[1] === "run" && process.env.JIGUANG_SKILL_RETRY_CHECK) {
			try {
				retry = JSON.parse(process.env.JIGUANG_SKILL_RETRY_CHECK);
			} catch {
				fail("SETUP_ARGUMENT_INVALID");
			}
			if (!record(retry) || typeof retry.revision !== "string" || typeof retry.checkedAt !== "string") fail("SETUP_ARGUMENT_INVALID");
		}
		const result = retry ? service.autoUpdate("run", true, void 0, retry) : service.autoUpdate(argv[1]);
		process.stdout.write(json({
			schemaVersion: 1,
			command: "skill-auto-update",
			...result
		}));
		return [
			"paused",
			"busy",
			"check-unavailable",
			"blocked",
			"retry-later"
		].includes(result.state) ? 2 : 0;
	}
	if (action === "upgrade") {
		let report;
		if (argv.length === 2 && argv[1] === "--check") report = service.upgradeCheck();
		else if (argv.length === 3 && argv[1] === "--approve") report = service.upgrade(argv[2]);
		else if (argv.length === 3 && argv[1] === "--skip") report = service.deferUpgrade(argv[2]);
		else if (argv.length === 2 && argv[1] === "--later") report = service.deferUpgrade();
		else fail("SETUP_ARGUMENT_INVALID");
		process.stdout.write(json({
			schemaVersion: 1,
			command: "skill-runtime-upgrade",
			...report
		}));
		return [
			"updated",
			"up-to-date",
			"skipped",
			"deferred"
		].includes(report.state) ? 0 : [
			"needs-update",
			"needs-install",
			"needs-channel-update"
		].includes(report.state) ? 3 : 2;
	}
	if (!["check", "install"].includes(action)) fail("SETUP_ARGUMENT_INVALID");
	let bundle, approval;
	for (let index = 1; index < argv.length; index += 2) {
		const key = argv[index], value = argv[index + 1];
		if (!value) fail("SETUP_ARGUMENT_INVALID");
		if (key === "--bundle" && bundle === void 0) bundle = path.resolve(value);
		else if (key === "--approve" && approval === void 0 && action === "install") approval = value;
		else fail("SETUP_ARGUMENT_INVALID");
	}
	const report = action === "check" ? service.check(bundle) : service.install(approval, bundle);
	process.stdout.write(json({
		schemaVersion: 1,
		command: "skill-runtime-" + action,
		...report
	}));
	return report.state === "ready" ? 0 : report.state === "needs-install" ? 3 : 2;
}
let direct = import.meta.main;
if (direct === void 0 && process.argv[1]) {
	const entry = path.resolve(process.argv[1]);
	try {
		direct = pathToFileURL(realpathSync(entry)).href === import.meta.url || enteredManagedAlias(entry);
	} catch {}
}
if (direct) try {
	process.exitCode = await main(process.argv.slice(2));
} catch (error) {
	const code = /^(?:SETUP_[A-Z_]+|NPM_UNAVAILABLE)$/u.test(error.message) ? error.message : "SETUP_FAILED";
	const permission = ["SETUP_PERMISSION_INVALID", "NPM_UNAVAILABLE"].includes(code) ? error.permission : void 0;
	process.stdout.write(json({
		schemaVersion: 1,
		state: "failed",
		code,
		...permission ? { permission } : {},
		...code === "SETUP_STATE_NOT_WRITABLE" ? {
			requiredDirectory: error.requiredDirectory,
			message: "此命令需要写入极光 Skill 的升级协调状态目录。"
		} : {},
		...code === "SETUP_PUBLIC_PACKAGE_NOT_FOUND" ? { message: "公共 npm 包或指定版本不存在，可能尚未发布。请核对版本或提供已验证的本地交付包；不会自动重试、降级或切换来源。" } : {}
	}));
	process.exitCode = 2;
}
export { main, prepareInstalledPrivateRuntime, runtime };
