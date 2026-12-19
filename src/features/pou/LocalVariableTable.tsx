import type { LocalVarSection, LocalVariable, Pou } from '../../types';
import { BUILTIN_FB_NAMES, normalizeElementaryType } from '../../fblib';
import { POU_KIND_LABELS, getPous } from '../../project/pous';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';

const SECTION_LABELS: Record<LocalVarSection, string> = {
  VAR_INPUT: 'VAR_INPUT 输入（调用方绑定）',
  VAR_OUTPUT: 'VAR_OUTPUT 输出（返回调用方）',
  VAR_IN_OUT: 'VAR_IN_OUT 输入输出',
  VAR: 'VAR 静态（跨扫描保持）',
  VAR_TEMP: 'VAR_TEMP 临时（每次调用清零）',
};

const SECTIONS: LocalVarSection[] = ['VAR_INPUT', 'VAR_OUTPUT', 'VAR_IN_OUT', 'VAR', 'VAR_TEMP'];

const ELEMENTARY = ['BOOL', 'INT', 'DINT', 'REAL', 'TIME', 'WORD'];

interface LocalVariableTableProps {
  pou: Pou;
  locked: boolean;
}

/**
 * POU 局部变量表：VAR_INPUT / VAR_OUTPUT / VAR_IN_OUT / VAR / VAR_TEMP。
 *
 * 规则（与 `compiler/pouScope.ts` 一致）：
 * - 局部变量只有符号，不占 I/Q/M 地址；
 * - VAR_TEMP 只支持基本类型，每次调用清零；
 * - 类型为内建 FB（TON/CTU/PID...）或自定义 FB 名称时，该变量是一个**实例**
 *   （实例路径 例：MAIN.MyTimer），用 CAll 元件调用；
 * - 写 VAR_INPUT 会给出 W6002 警告（输入由调用方绑定）。
 */
export function LocalVariableTable({ pou, locked }: LocalVariableTableProps) {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const pous = getPous(project);
  const userFbs = pous.filter((item) => item.kind === 'FUNCTION_BLOCK').map((item) => item.name);
  const typeOptions = [...ELEMENTARY, ...BUILTIN_FB_NAMES, ...userFbs];

  const grouped = SECTIONS.map((section) => ({
    section,
    variables: pou.variables.filter((variable) => variable.section === section),
  }));

  const update = (variable: LocalVariable, patch: Partial<LocalVariable>) => {
    projectStore.dispatch({ type: 'var/updateLocal', pouId: pou.id, variableId: variable.id, patch });
  };

  const remove = (variable: LocalVariable) => {
    projectStore.dispatch({ type: 'var/deleteLocal', pouId: pou.id, variableId: variable.id });
  };

  const add = (section: LocalVarSection) => {
    projectStore.dispatch({ type: 'var/addLocal', pouId: pou.id, section });
  };

  const isInstanceType = (type: string) => !normalizeElementaryType(type);

  return (
    <div className="lm-localvars" data-pou-name={pou.name}>
      <div className="lm-localvars__head">
        <span className="lm-localvars__title">
          局部变量 · {pou.name}（{POU_KIND_LABELS[pou.kind]}）
        </span>
        <span className="lm-localvars__hint">
          局部变量不占 I/Q/M 地址；实例路径形如 <code>{pou.name}.实例名</code>，状态保存在实例区
        </span>
      </div>

      {grouped.map(({ section, variables }) => (
        <section className="lm-localvars__group" key={section} data-section={section}>
          <header className="lm-localvars__group-head">
            <span className="lm-localvars__group-title">{SECTION_LABELS[section]}</span>
            <button
              type="button"
              className="lm-localvars__add"
              disabled={locked}
              onClick={() => add(section)}
              data-action={`add-${section}`}
            >
              ＋ 添加
            </button>
          </header>
          {variables.length === 0 ? (
            <p className="lm-localvars__empty">
              {section === 'VAR'
                ? '暂无静态变量；需要跨扫描保持的中间量或功能块实例请加在这里'
                : section === 'VAR_TEMP'
                  ? '暂无临时变量（每次调用重新初始化，不保持）'
                  : '暂无变量'}
            </p>
          ) : (
            <table className="lm-localvars__table">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>类型</th>
                  <th>初值 / 说明</th>
                  <th aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {variables.map((variable) => {
                  const instance = isInstanceType(variable.type);
                  return (
                    <tr key={variable.id} data-var-name={variable.name} data-var-type={variable.type}>
                      <td>
                        <input
                          className="lm-localvars__input"
                          value={variable.name}
                          disabled={locked}
                          aria-label={`${variable.name} 名称`}
                          onChange={(event) => update(variable, { name: event.target.value })}
                        />
                      </td>
                      <td>
                        <select
                          className="lm-localvars__input"
                          value={variable.type}
                          disabled={locked}
                          aria-label={`${variable.name} 类型`}
                          onChange={(event) => update(variable, { type: event.target.value })}
                        >
                          {!typeOptions.includes(variable.type) ? (
                            <option value={variable.type}>{variable.type}</option>
                          ) : null}
                          {ELEMENTARY.map((type) => (
                            <option key={type} value={type}>
                              {type}
                            </option>
                          ))}
                          <optgroup label="内建功能块（实例）">
                            {BUILTIN_FB_NAMES.map((type) => (
                              <option key={type} value={type}>
                                {type}
                              </option>
                            ))}
                          </optgroup>
                          {userFbs.length > 0 ? (
                            <optgroup label="自定义功能块（实例）">
                              {userFbs.map((type) => (
                                <option key={type} value={type}>
                                  {type}
                                </option>
                              ))}
                            </optgroup>
                          ) : null}
                        </select>
                      </td>
                      <td>
                        {instance ? (
                          <span className="lm-localvars__instance">
                            实例 {pou.name}.{variable.name} · 用 CALL 元件调用
                          </span>
                        ) : (
                          <input
                            className="lm-localvars__input"
                            value={variable.comment ?? ''}
                            placeholder="可选说明"
                            disabled={locked}
                            aria-label={`${variable.name} 说明`}
                            onChange={(event) => update(variable, { comment: event.target.value })}
                          />
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="lm-localvars__remove"
                          disabled={locked}
                          onClick={() => remove(variable)}
                          aria-label={`删除变量 ${variable.name}`}
                        >
                          删除
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      ))}
      <p className="lm-localvars__foot">
        VAR_INPUT / VAR_OUTPUT 会成为 FB 的引脚（CALL 元件里绑定）；VAR_TEMP 每次调用清零，不能声明为实例类型。
      </p>
    </div>
  );
}

export default LocalVariableTable;
