/**
 * 库版本号工具：语义化版本 `MAJOR.MINOR.PATCH`（只落地三段数字，不接受预发布后缀）。
 *
 * 取舍（诚实边界）：不实现 `1.0.0-beta.1` 这类预发布版本与范围约束（`^1.2`、`~1.2`），
 * 依赖只比较"记录的版本是否等于本地安装的版本"，避免假装支持完整的语义化版本求解。
 */

export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
}

const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;

/** 解析版本号；不合法返回 null */
export function parseVersion(value: string): ParsedVersion | null {
  const match = VERSION_PATTERN.exec(value.trim());
  if (!match) return null;
  const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (![major, minor, patch].every((part) => Number.isSafeInteger(part) && part >= 0)) return null;
  return { major, minor, patch };
}

export function isValidVersion(value: string): boolean {
  return parseVersion(value) !== null;
}

/** 版本比较：a>b 返回 1，相等 0，a<b 返回 -1；非法版本按 0.0.0 处理 */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a) ?? { major: 0, minor: 0, patch: 0 };
  const right = parseVersion(b) ?? { major: 0, minor: 0, patch: 0 };
  if (left.major !== right.major) return left.major > right.major ? 1 : -1;
  if (left.minor !== right.minor) return left.minor > right.minor ? 1 : -1;
  if (left.patch !== right.patch) return left.patch > right.patch ? 1 : -1;
  return 0;
}

/** 升一个 PATCH 版本（"另存为新版本"用）；非法版本从 0.0.0 起算 */
export function bumpPatch(value: string): string {
  const parsed = parseVersion(value) ?? { major: 0, minor: 0, patch: 0 };
  return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
}

/** 取两个版本中较大的一个（非法版本视为 0.0.0） */
export function maxVersion(a: string, b: string): string {
  return compareVersions(a, b) >= 0 ? a : b;
}
