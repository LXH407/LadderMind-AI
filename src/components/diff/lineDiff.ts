/**
 * 行级 Diff（LCS）：用于梯级「元件行」的 before/after 对照。
 * 输入规模受单梯级元件上限（≤64）约束，O(n·m) 足够。
 */
export type LineDiffKind = 'same' | 'add' | 'remove';

export interface LineDiff {
  kind: LineDiffKind;
  text: string;
}

export function diffLines(before: string[], after: string[]): LineDiff[] {
  const n = before.length;
  const m = after.length;
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));

  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i][j] =
        before[i] === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const result: LineDiff[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      result.push({ kind: 'same', text: before[i] });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      result.push({ kind: 'remove', text: before[i] });
      i += 1;
    } else {
      result.push({ kind: 'add', text: after[j] });
      j += 1;
    }
  }
  while (i < n) {
    result.push({ kind: 'remove', text: before[i] });
    i += 1;
  }
  while (j < m) {
    result.push({ kind: 'add', text: after[j] });
    j += 1;
  }
  return result;
}
