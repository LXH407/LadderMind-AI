/**
 * IL 视图（只读）：把 `ilMap` 的纯映射接到编译产物上，并提供复制 / 导出。
 *
 * 这里只做"读产物 + 渲染"，不含任何编辑能力：第一版不做 IL 反向编译，
 * 界面上直接写"只读，编辑请用 LD 或 ST"。
 */
import { useMemo, useState } from 'react';
import type { LadderProject, Pou } from '../../types';
import type { IlLine } from './ilMap';
import Button from '../../components/common/Button';
import Badge from '../../components/common/Badge';
import { toast } from '../../store/actions';
import { downloadText, sanitizeFilename } from '../../utils/download';
import { getCompileArtifact } from '../../engine';
import { mapListingToIl } from './ilMap';
import './il.css';

export interface IlText {
  lines: IlLine[];
  /** 纯 IL 文本（含 `;` 注释头），用于复制 / 导出 */
  text: string;
  /** 指令表里该 POU 的行数（含标签），用于逐行对照验收 */
  listingCount: number;
  errors: string[];
}

function renderIlText(pou: Pou, lines: IlLine[], compilerVersion: string, fingerprint: string): string {
  const header = [
    '; LadderMind AI · IL 视图（只读）',
    `; POU: ${pou.name}（${pou.kind}）`,
    `; 指令数: ${lines.filter((line) => line.kind === 'instr').length} / 标签数: ${lines.filter((line) => line.kind === 'label').length}`,
    '; 三地址 IL：每条 IR 指令一行，t0/t1… 为编译器临时槽；本视图不做 IL 反向编译',
    `; 编译器: ${compilerVersion || '—'} · 指纹: ${fingerprint}`,
  ];
  const body = lines.map((line) => {
    const padding = Math.max(0, 7 - line.mnemonic.length);
    const head = `${line.mnemonic}${' '.repeat(padding)}${line.operands ? ` ${line.operands}` : ''}`;
    return line.comment ? `${head}    (* ${line.comment} *)` : head;
  });
  return [...header, ...body].join('\n');
}

/** 生成某个 POU 的 IL 文本（只读视图，不反向编译） */
export function buildIlText(pou: Pou, project: LadderProject): IlText {
  const { result } = getCompileArtifact(project);
  const errors = result.errors
    .filter((error) => error.severity === 'error')
    .map((error) => `${error.code} ${error.message}`);
  const { lines, listingCount } = mapListingToIl(result.listing.lines, project, pou.id);
  return {
    lines,
    text: renderIlText(pou, lines, result.ir?.compilerVersion ?? '', result.fingerprint),
    listingCount,
    errors,
  };
}

interface IlViewProps {
  pou: Pou;
  project: LadderProject;
}

export function IlView({ pou, project }: IlViewProps) {
  const il = useMemo(() => buildIlText(pou, project), [pou, project]);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (il.errors.length > 0) return;
    try {
      await navigator.clipboard.writeText(il.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
      toast('success', `已复制 ${pou.name} 的 IL 文本（${il.lines.length} 行）`);
    } catch {
      toast('danger', '复制失败：浏览器拒绝剪贴板写入，请手动选中文本复制');
    }
  };

  const exportIl = () => {
    const filename = `${sanitizeFilename(project.name)}-${sanitizeFilename(pou.name)}.il`;
    downloadText(filename, il.text, 'text/plain;charset=utf-8');
    toast('success', `已导出 ${filename}`);
  };

  const instrCount = il.lines.filter((line) => line.kind === 'instr').length;

  return (
    <div className="lm-il" data-il-pou={pou.name} data-il-count={il.lines.length} data-il-listing={il.listingCount}>
      <div className="lm-il__banner" data-il-readonly>
        <Badge tone="warning">只读</Badge>
        <span>
          IL 是指令表的 IEC 风格呈现：<strong>只读，编辑请用 LD 或 ST</strong>。第一版不做 IL 反向编译，
          这里改不了程序（也没有输入框），避免"改了不生效"的假功能。
        </span>
      </div>

      <div className="lm-il__toolbar">
        <span className="lm-il__stat">
          {pou.name} · {instrCount} 条指令 / {il.lines.length - instrCount} 个标签 · 与指令表逐行对应（{il.listingCount} 行）
        </span>
        <div className="lm-il__actions">
          <Button size="sm" onClick={copy} disabled={il.errors.length > 0}>
            {copied ? '已复制' : '复制 IL'}
          </Button>
          <Button size="sm" variant="primary" onClick={exportIl} disabled={il.errors.length > 0}>
            导出 .il
          </Button>
        </div>
      </div>

      {il.errors.length > 0 ? (
        <div className="lm-il__errors" role="alert">
          <strong>当前项目编译失败，无法生成 IL（{il.errors.length} 条错误）</strong>
          <ul>
            {il.errors.slice(0, 5).map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="lm-il__code-wrap">
          <ol className="lm-il__code" aria-label={`${pou.name} 的 IL 文本`}>
            {il.lines.map((line) => (
              <li
                key={`${line.index}-${line.address}`}
                className={`lm-il__line${line.kind === 'label' ? ' lm-il__line--label' : ''}`}
                data-il-address={line.address}
                data-il-mnemonic={line.mnemonic}
              >
                <span className="lm-il__addr">{line.address}</span>
                <span className="lm-il__mnemonic">{line.mnemonic}</span>
                <span className="lm-il__operands">{line.operands}</span>
                {line.comment ? <span className="lm-il__comment">{`(* ${line.comment} *)`}</span> : null}
              </li>
            ))}
          </ol>
        </div>
      )}

      <p className="lm-il__foot">
        助记符映射：LOAD_BIT/LOAD_LOCAL → <code>LD</code>、STORE_* → <code>OUT</code>、SET/RST → <code>S</code>/<code>R</code>、
        CALL → <code>CAL</code>、MOV → <code>MOVE</code>、EDGE_R/F → <code>R_TRIG</code>/<code>F_TRIG</code>，
        其余保持原名（如 TON / PID / JMPC）。操作数按 IR 的 dst / a / b / c 顺序列出，
        <code>t0…</code> 是编译器临时槽；这是三地址 IL 呈现，<strong>不是可回编译的栈式 IL</strong>。
      </p>
    </div>
  );
}

export default IlView;
