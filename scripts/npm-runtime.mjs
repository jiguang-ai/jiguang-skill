import { lstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

/** 仅由已经运行的 Node 和固定系统前缀派生；不读取 PATH 或 npm 环境入口。 */
export function npmCandidates(executable, platform) {
  const paths = platform === "win32" ? path.win32 : path.posix;
  const directory = paths.dirname(executable);
  const prefix = paths.dirname(directory);
  const candidates = [
    { root: paths.join(directory, "node_modules/npm"), anchor: directory },
    { root: paths.join(prefix, "lib/node_modules/npm"), anchor: prefix, homebrew: platform === "darwin" && ["/usr/local", "/opt/homebrew"].includes(prefix) },
    { root: paths.join(prefix, "node_modules/npm"), anchor: prefix },
  ];
  if (platform === "win32") {
    for (const folder of ["Program Files", "Program Files (x86)"]) {
      const anchor = paths.join(paths.parse(executable).root, folder, "nodejs");
      candidates.push({ root: paths.join(anchor, "node_modules/npm"), anchor });
    }
  } else {
    for (const anchor of platform === "darwin" ? ["/usr", "/usr/local", "/opt/homebrew"] : ["/usr", "/usr/local"]) {
      candidates.push({ root: paths.join(anchor, "lib/node_modules/npm"), anchor, homebrew: platform === "darwin" && anchor !== "/usr" });
      candidates.push({ root: paths.join(anchor, "share/nodejs/npm"), anchor });
    }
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
    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory()) || realpathSync(current) !== current) throw new Error("NPM_UNAVAILABLE");
    if (platform !== "win32" && ((stat.mode & 0o022) !== 0 || (stat.uid !== 0 && stat.uid !== process.getuid?.()))) {
      throw Object.assign(new Error("NPM_UNAVAILABLE"), {
        permission: { path: current, mode: (stat.mode & 0o7777).toString(8).padStart(4, "0"), source: "npm" },
      });
    }
    if (current === anchor) break;
    current = path.dirname(current);
  }
}

/** 开发引导在依赖/编译产物不存在时也可运行；与宿主同一可信候选契约，由等价矩阵约束。 */
export function validateNpmCandidate(candidate, platform) {
  try {
    try { lstatSync(candidate.root); } catch (error) {
      if (error.code === "ENOENT") return undefined;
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
export function resolveNpmCli(node = process.execPath) {
  let executable;
  try { executable = realpathSync(node); } catch { throw new Error("NPM_UNAVAILABLE"); }
  for (const candidate of npmCandidates(executable, process.platform)) {
    const cli = validateNpmCandidate(candidate, process.platform);
    if (cli) return cli;
  }
  throw new Error("NPM_UNAVAILABLE");
}
