/** 将任意项目名转为安全的文件名片段 */
export function sanitizeFilename(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, '-');
  const safe = trimmed.replace(/[\\/:*?"<>|]/g, '');
  return safe || 'laddermind-project';
}

/** 触发浏览器下载一个 JSON 文件 */
export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename.endsWith('.json') ? filename : `${filename}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
