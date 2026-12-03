import {
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  fstatSync,
  readFileSync,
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
      mkdirSync(current, { mode: 0o700 });
    }
    const stat = lstatSync(current);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      realpathSync(current) !== current
    )
      fail("SETUP_PATH_UNSAFE");
    if (
      process.platform !== "win32" &&
      ((stat.uid !== 0 && stat.uid !== process.getuid?.()) ||
        ((stat.mode & 0o022) !== 0 &&
          !(stat.uid === 0 && (stat.mode & 0o1000) !== 0)))
    )
      fail("SETUP_PERMISSION_INVALID");
    if (
      current === target &&
      process.platform !== "win32" &&
      ((stat.uid !== 0 && stat.uid !== process.getuid?.()) ||
        (stat.mode & 0o022) !== 0 ||
        (privateMode &&
          (stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)))
    )
      fail("SETUP_PERMISSION_INVALID");
  }
  return true;
}
