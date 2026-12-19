import { useEffect, useMemo, useRef, useState } from 'react';
import type { Pou } from '../../types';
import { compileProject } from '../../compiler';
import { generateStForPou } from '../../ai/stGenerator';
import { getPous, withPous } from '../../project/pous';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { toast } from '../../store/actions';
import Button from '../../components/common/Button';
import Badge from '../../components/common/Badge';
import StConvertDiffModal from './StConvertDiffModal';

export interface StEditorProps {
  pou: Pou;
  locked: boolean;
  /** 转换为 ST / 切回梯形图后通知外层同步页签 */
  onBodyKindChange?: (kind: 'ld' | 'st') => void;
}

const LINE_HEIGHT = 20;

function lineAt(text: string, line: number): number {
  const lines = text.split('\n');
  let offset = 0;
  for (let index = 0; index < Math.min(line - 1, lines.length); index += 1) offset += lines[index].length + 1;
  return Math.min(offset, text.length);
}

/**
 * ST 编辑器：等宽文本域 + 行号 + 错误行高亮 + 诊断列表（点击跳行）。
 *
 * 诊断来自与正式编译完全相同的 `compileProject`：把草稿替换进项目副本后编译，
 * 因此行号 / 列号 / 诊断码与「保存后」一致，不会出现两套口径。
 */
export function StEditor({ pou, locked, onBodyKindChange }: StEditorProps) {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const isSt = pou.bodyKind === 'st';
  const [draft, setDraft] = useState(() => (isSt ? pou.stCode ?? '' : ''));
  const [showDiff, setShowDiff] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const highlightRef = useRef<HTMLDivElement | null>(null);

  const generated = useMemo(() => (isSt ? '' : generateStForPou(pou)), [isSt, pou]);

  useEffect(() => {
    setDraft(isSt ? pou.stCode ?? '' : '');
  }, [pou.id, pou.bodyKind, project.id, isSt, pou.stCode]);

  const effectiveCode = isSt ? draft : generated;
  const dirty = isSt && draft !== (pou.stCode ?? '');

  const compile = useMemo(() => {
    const pous = getPous(project);
    const preview = withPous(
      project,
      pous.map((item) => (item.id === pou.id ? { ...item, bodyKind: 'st' as const, stCode: effectiveCode } : item)),
    );
    const started = performance.now();
    const result = compileProject(preview);
    return { result, elapsed: performance.now() - started };
  }, [project, pou.id, effectiveCode]);

  const diagnostics = compile.result.errors;
  const errorCount = diagnostics.filter((error) => error.severity === 'error').length;
  const warningCount = diagnostics.filter((error) => error.severity === 'warning').length;
  const lines = effectiveCode.split('\n');
  const errorLines = new Set<number>();
  const warningLines = new Set<number>();
  for (const error of diagnostics) {
    if (!error.line || error.pouId !== pou.id) continue;
    if (error.severity === 'error') errorLines.add(error.line);
    else warningLines.add(error.line);
  }

  const syncScroll = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    if (gutterRef.current) gutterRef.current.scrollTop = textarea.scrollTop;
    if (highlightRef.current) highlightRef.current.style.transform = `translateY(${-textarea.scrollTop}px)`;
  };

  const gotoLine = (line: number) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const offset = lineAt(effectiveCode, line);
    textarea.focus();
    textarea.setSelectionRange(offset, offset);
    textarea.scrollTop = Math.max(0, (line - 1) * LINE_HEIGHT - LINE_HEIGHT * 3);
    syncScroll();
  };

  const save = () => {
    if (locked) return;
    projectStore.dispatch({ type: 'pou/setStCode', pouId: pou.id, stCode: draft });
    toast(errorCount > 0 ? 'warning' : 'success', errorCount > 0 ? `已保存 ST 体，${errorCount} 条 error（见诊断列表）` : '已保存 ST 体并编译通过');
  };

  const convertToSt = () => {
    if (locked) return;
    setShowDiff(true);
  };

  const confirmConvert = () => {
    setShowDiff(false);
    projectStore.dispatch({ type: 'pou/setBodyKind', pouId: pou.id, bodyKind: 'st', stCode: generated });
    setDraft(generated);
    onBodyKindChange?.('st');
    toast('success', '已转换为 ST 体（原梯形图保留，可随时切回）');
  };

  const switchToLadder = () => {
    if (locked || pou.rungs.length === 0) return;
    projectStore.dispatch({ type: 'pou/setBodyKind', pouId: pou.id, bodyKind: 'ld' });
    onBodyKindChange?.('ld');
    toast('success', '已切回梯形图体（ST 代码保留）');
  };

  return (
    <div className="lm-st" data-st-editor data-pou-id={pou.id}>
      <div className="lm-st__toolbar">
        <div className="lm-st__toolbar-main">
          <span data-st-status>
            <Badge tone={errorCount > 0 ? 'danger' : 'success'}>
              {errorCount > 0 ? `${errorCount} error` : '0 error'} · {warningCount} warning
            </Badge>
          </span>
          <span className="lm-st__hint">
            {isSt ? `ST 体 · ${lines.length} 行 · 编译 ${compile.elapsed.toFixed(1)}ms` : '当前为梯形图体 · 下方是自动生成的 ST 预览'}
          </span>
          {pou.kind === 'FUNCTION' ? (
            <label className="lm-st__return">
              返回类型
              <select
                value={pou.returnType ?? 'BOOL'}
                disabled={locked}
                onChange={(event) =>
                  projectStore.dispatch({
                    type: 'pou/setReturnType',
                    pouId: pou.id,
                    returnType: event.target.value as NonNullable<Pou['returnType']>,
                  })
                }
                aria-label="函数返回类型"
              >
                {['BOOL', 'INT', 'DINT', 'REAL', 'WORD', 'TIME'].map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
        <div className="lm-st__actions">
          {isSt ? (
            <Button size="sm" variant="primary" onClick={save} disabled={locked || !dirty} data-st-save>
              保存并编译
            </Button>
          ) : (
            <Button size="sm" variant="primary" onClick={convertToSt} disabled={locked} data-st-convert>
              转为 ST 体（Diff 确认）
            </Button>
          )}
          {isSt ? (
            <Button
              size="sm"
              onClick={switchToLadder}
              disabled={locked || pou.rungs.length === 0}
              title={pou.rungs.length === 0 ? '该 POU 没有保留的梯级，无法切回梯形图' : '切回梯形图体（ST 代码保留）'}
              data-st-to-ladder
            >
              切回梯形图
            </Button>
          ) : (
            <Button size="sm" onClick={() => setShowDiff(true)} disabled={locked} data-st-preview>
              查看 Diff
            </Button>
          )}
        </div>
      </div>

      <div className="lm-st__editor">
        <div className="lm-st__gutter" ref={gutterRef} aria-hidden="true">
          {lines.map((_, index) => {
            const line = index + 1;
            const tone = errorLines.has(line) ? ' is-error' : warningLines.has(line) ? ' is-warning' : '';
            return (
              <div key={`gutter-${line}`} className={`lm-st__line-no${tone}`}>
                {line}
              </div>
            );
          })}
        </div>
        <div className="lm-st__code">
          <div className="lm-st__highlights" ref={highlightRef} aria-hidden="true">
            {[...errorLines].map((line) => (
              <div key={`error-${line}`} className="lm-st__highlight is-error" style={{ top: (line - 1) * LINE_HEIGHT }} />
            ))}
            {[...warningLines].map((line) => (
              <div key={`warning-${line}`} className="lm-st__highlight is-warning" style={{ top: (line - 1) * LINE_HEIGHT }} />
            ))}
          </div>
          <textarea
            ref={textareaRef}
            className="lm-st__textarea"
            value={effectiveCode}
            readOnly={!isSt || locked}
            onChange={(event) => setDraft(event.target.value)}
            onScroll={syncScroll}
            wrap="off"
            spellCheck={false}
            aria-label="ST 代码编辑器"
            placeholder="(* 在这里编写 ST 子集，例如：*)\nIF X0 THEN\n  Y0 := TRUE;\nEND_IF;"
            data-st-textarea
          />
        </div>
      </div>

      <div className="lm-st__diagnostics" data-st-diagnostics>
        <div className="lm-st__diagnostics-head">
          <span>诊断列表</span>
          <span className="lm-st__diagnostics-count">
            {errorCount} error / {warningCount} warning
          </span>
        </div>
        {diagnostics.length === 0 ? (
          <p className="lm-st__empty">0 error / 0 warning。保存后即为当前 POU 的编译结果。</p>
        ) : (
          <ul className="lm-st__diagnostic-list">
            {diagnostics.slice(0, 80).map((diagnostic, index) => {
              const local = diagnostic.pouId === pou.id && diagnostic.line;
              return (
                <li key={`${diagnostic.code}-${index}-${diagnostic.line ?? 0}`}>
                  <button
                    type="button"
                    className={`lm-st__diagnostic is-${diagnostic.severity}`}
                    onClick={() => diagnostic.line && gotoLine(diagnostic.line)}
                    disabled={!local}
                    title={local ? '跳到对应行' : '该诊断不属于当前 POU'}
                  >
                    <span className="lm-st__diagnostic-code">{diagnostic.code}</span>
                    {diagnostic.line ? (
                      <span className="lm-st__diagnostic-loc">
                        {diagnostic.line}:{diagnostic.column ?? 1}
                      </span>
                    ) : null}
                    <span className="lm-st__diagnostic-message">{diagnostic.message}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {showDiff ? (
        <StConvertDiffModal
          title={`${pou.name}：梯形图体 → ST 体`}
          before={pou.stCode ?? ''}
          after={generated}
          onCancel={() => setShowDiff(false)}
          onConfirm={confirmConvert}
        />
      ) : null}
    </div>
  );
}

export default StEditor;
