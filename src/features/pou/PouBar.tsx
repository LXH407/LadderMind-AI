import { useState } from 'react';
import type { Pou } from '../../types';
import Badge from '../../components/common/Badge';
import { POU_KIND_LABELS, findCallSites, getPou, getPous } from '../../project/pous';
import { toast } from '../../store/actions';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';

/**
 * POU 列表条：切换编辑对象 / 新建（PROGRAM 或 FUNCTION_BLOCK）/ 重命名 / 删除。
 *
 * 删除规则（与编译器一致）：
 * - MAIN 不可删除；
 * - 被其他 POU 的 CALL 元件引用时禁止删除，并说明引用位置（POU + 梯级 + 实例）。
 */
export function PouBar({ locked }: { locked: boolean }) {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const activePouId = useStoreSelector(projectStore, (state) => state.activePouId);
  const pous = getPous(project);
  const active: Pou = getPou(project, activePouId);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(active.name);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const startRename = () => {
    setDraft(active.name);
    setRenaming(true);
  };

  const commitRename = () => {
    const name = draft.trim();
    setRenaming(false);
    if (!name || name === active.name) return;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      toast('danger', 'POU 名称必须是标识符（字母 / 下划线开头，只含字母、数字、下划线）');
      return;
    }
    projectStore.dispatch({ type: 'pou/rename', pouId: active.id, name });
  };

  const remove = () => {
    const sites = findCallSites(project, active);
    if (sites.length > 0) {
      const where = sites
        .slice(0, 3)
        .map((site) => `${site.pouName} 第 ${site.rungOrder} 梯级（${site.instance}）`)
        .join('、');
      toast('danger', `${active.name} 正在被调用，不能删除：${where}${sites.length > 3 ? ' 等' : ''}`);
      setConfirmDelete(null);
      return;
    }
    if (confirmDelete !== active.id) {
      setConfirmDelete(active.id);
      toast('warning', `再次点击「确认删除」将删除 ${active.name}（含其梯级与局部变量）`);
      return;
    }
    projectStore.dispatch({ type: 'pou/delete', pouId: active.id });
    setConfirmDelete(null);
    toast('success', `已删除 ${active.name}`);
  };

  return (
    <div className="lm-poubar" data-active-pou={active.name}>
      <div className="lm-poubar__list" role="tablist" aria-label="POU 列表">
        {pous.map((pou) => {
          const isActive = pou.id === active.id;
          const callCount = findCallSites(project, pou).length;
          return (
            <button
              key={pou.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`lm-poubar__item${isActive ? ' is-active' : ''}`}
              data-pou-id={pou.id}
              data-pou-name={pou.name}
              data-pou-kind={pou.kind}
              onClick={() => projectStore.dispatch({ type: 'pou/select', pouId: pou.id })}
              title={`${pou.name} · ${POU_KIND_LABELS[pou.kind]}${callCount ? ` · 被调用 ${callCount} 次` : ''}`}
            >
              <span className="lm-poubar__name">{pou.name}</span>
              <span className="lm-poubar__kind">{POU_KIND_LABELS[pou.kind]}</span>
              {callCount > 0 ? <span className="lm-poubar__badge">{callCount}</span> : null}
            </button>
          );
        })}
      </div>

      <div className="lm-poubar__actions">
        {renaming ? (
          <div className="lm-poubar__rename">
            <input
              className="lm-poubar__input"
              value={draft}
              autoFocus
              aria-label="POU 名称"
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commitRename}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commitRename();
                }
                if (event.key === 'Escape') setRenaming(false);
              }}
            />
          </div>
        ) : (
          <>
            <button
              type="button"
              className="lm-poubar__btn"
              disabled={locked}
              onClick={() => projectStore.dispatch({ type: 'pou/create', kind: 'FUNCTION_BLOCK' })}
              title="新建功能块（有实例数据，可被多次调用）"
              data-action="pou-create-fb"
            >
              ＋ 功能块
            </button>
            <button
              type="button"
              className="lm-poubar__btn"
              disabled={locked}
              onClick={() => projectStore.dispatch({ type: 'pou/create', kind: 'FUNCTION' })}
              title="新建函数（无状态，可在 ST 表达式里调用并取返回值）"
              data-action="pou-create-function"
            >
              ＋ 函数
            </button>
            <button
              type="button"
              className="lm-poubar__btn"
              disabled={locked}
              onClick={() => projectStore.dispatch({ type: 'pou/create', kind: 'PROGRAM' })}
              title="新建程序（按项目顺序周期执行）"
              data-action="pou-create-program"
            >
              ＋ 程序
            </button>
            <button type="button" className="lm-poubar__btn" disabled={locked} onClick={startRename} data-action="pou-rename">
              重命名
            </button>
            <button
              type="button"
              className={`lm-poubar__btn${confirmDelete === active.id ? ' is-danger' : ''}`}
              disabled={locked || active.id === pous[0].id}
              onClick={remove}
              title={active.id === pous[0].id ? 'MAIN 是默认程序，不能删除' : '删除当前 POU（被调用时禁止）'}
              data-action="pou-delete"
            >
              {confirmDelete === active.id ? '确认删除' : '删除'}
            </button>
          </>
        )}
      </div>

      <div className="lm-poubar__meta">
        <Badge tone="primary">{active.name}</Badge>
        <span className="lm-poubar__hint">
          {POU_KIND_LABELS[active.kind]} · {active.rungs.length} 梯级 · {active.variables.length} 局部变量
          {active.kind === 'PROGRAM' ? ' · 周期执行（按 POU 顺序）' : active.kind === 'FUNCTION_BLOCK' ? ' · 有实例数据，可多次调用' : ` · 无状态 · 返回 ${active.returnType ?? 'BOOL'}（ST 调用内联求值）`}
        </span>
      </div>
    </div>
  );
}

export default PouBar;
