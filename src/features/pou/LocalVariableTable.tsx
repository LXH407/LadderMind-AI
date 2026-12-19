import { Fragment, useState } from 'react';
import type { LocalVarSection, LocalVariable, Pou, UdtDef, UdtFieldDef } from '../../types';
import { BUILTIN_FB_NAMES, normalizeElementaryType } from '../../fblib';
import { POU_KIND_LABELS, getPous } from '../../project/pous';
import { buildProjectLayout } from '../../compiler/pouScope';
import { buildDataTypeTable, type DataTypeInfo } from '../../compiler/dataTypes';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { simStore } from '../../store/simStore';
import { formatValue } from '../../utils/format';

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

interface FieldRow {
  key: string;
  label: string;
  fieldIndex: number;
  type: string;
  depth: number;
}

/**
 * POU 局部变量表：VAR_INPUT / VAR_OUTPUT / VAR_IN_OUT / VAR / VAR_TEMP。
 *
 * 规则（与 `compiler/pouScope.ts` 一致）：
 * - 局部变量只有符号，不占 I/Q/M 地址；
 * - VAR_TEMP 只支持基本类型，每次调用清零；
 * - 类型为内建 FB（TON/CTU/PID...）或自定义 FB 名称时，该变量是一个**实例**；
 * - 数组 / UDT 存放在实例区，按 16B 字段粒度连续布局（见 docs/compiler-and-instruction-set.md）。
 */
export function LocalVariableTable({ pou, locked }: LocalVariableTableProps) {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const fbFields = useStoreSelector(simStore, (state) => state.fbFields);
  const layout = buildProjectLayout(project);
  const types = buildDataTypeTable(project).types;
  const scope = layout.scopes.get(pou.id);
  const pous = getPous(project);
  const userFbs = pous.filter((item) => item.kind === 'FUNCTION_BLOCK').map((item) => item.name);
  const udtNames = (project.types ?? []).map((def) => def.name);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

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

  const toggle = (id: string) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const isInstanceType = (type: string) => !normalizeElementaryType(type) && !types.has(type.toUpperCase());

  /** 展开数组元素 / UDT 字段树（扁平行，带缩进） */
  const treeRows = (variable: LocalVariable): FieldRow[] => {
    const binding = scope?.bindings.get(variable.name.trim().toUpperCase());
    if (!binding) return [];
    const base = (binding.fieldOffset ?? 0);
    const element = binding.dataType;
    if (!element) return [];
    const rows: FieldRow[] = [];
    const pushFields = (type: DataTypeInfo, offset: number, prefix: string, depth: number) => {
      for (const field of type.order ?? []) {
        const fieldIndex = offset + field.offset;
        const label = `${prefix}.${field.name}`;
        if (field.array) {
          rows.push({ key: `${label}`, label: `${label}[${field.array.lower}..${field.array.upper}]`, fieldIndex, type: `ARRAY OF ${field.type.name}`, depth });
        } else if (field.type.kind === 'udt') {
          rows.push({ key: label, label, fieldIndex, type: `UDT ${field.type.name}`, depth });
          pushFields(field.type, fieldIndex, label, depth + 1);
        } else {
          rows.push({ key: label, label, fieldIndex, type: field.type.name, depth });
        }
      }
    };
    if (binding.array) {
      for (let index = binding.array.lower; index <= binding.array.upper; index += 1) {
        const fieldIndex = base + (index - binding.array.lower) * binding.array.stride;
        const label = `${variable.name}[${index}]`;
        rows.push({ key: label, label, fieldIndex, type: binding.array.element.name, depth: 0 });
        if (binding.array.element.kind === 'udt') pushFields(binding.array.element, fieldIndex, label, 1);
      }
    } else if (element.kind === 'udt') {
      pushFields(element, base, variable.name, 0);
    }
    return rows;
  };

  const typeEditor = (
    <details className="lm-localvars__types" data-testid="udt-editor">
      <summary>项目类型定义 TYPE（UDT）· {(project.types ?? []).length} 个</summary>
      <p className="lm-localvars__types-hint">
        字段可为基础类型、数组或另一个 UDT；禁止自引用与互相递归（编译期报 E6021）。UDT 变量只能声明在 POU 变量区。
      </p>
      {(project.types ?? []).map((def: UdtDef) => (
        <div className="lm-localvars__type" key={def.id} data-udt-name={def.name}>
          <div className="lm-localvars__type-head">
            <span className="lm-localvars__type-label">TYPE</span>
            <input
              className="lm-localvars__input"
              value={def.name}
              disabled={locked}
              aria-label={`类型 ${def.name} 名称`}
              onChange={(event) => projectStore.dispatch({ type: 'type/update', typeId: def.id, patch: { name: event.target.value } })}
            />
            <span className="lm-localvars__type-label">:</span>
            <span className="lm-localvars__type-struct">STRUCT</span>
            <button
              type="button"
              className="lm-localvars__remove"
              disabled={locked}
              onClick={() => projectStore.dispatch({ type: 'type/addField', typeId: def.id })}
            >
              ＋ 字段
            </button>
            <button
              type="button"
              className="lm-localvars__remove"
              disabled={locked}
              onClick={() => projectStore.dispatch({ type: 'type/delete', typeId: def.id })}
            >
              删除类型
            </button>
          </div>
          <table className="lm-localvars__table lm-localvars__table--fields">
            <thead>
              <tr>
                <th>字段名</th>
                <th>类型</th>
                <th>数组</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {def.fields.map((field: UdtFieldDef) => (
                <tr key={field.id} data-field-name={field.name}>
                  <td>
                    <input
                      className="lm-localvars__input"
                      value={field.name}
                      disabled={locked}
                      aria-label={`字段 ${field.name} 名称`}
                      onChange={(event) =>
                        projectStore.dispatch({ type: 'type/updateField', typeId: def.id, fieldId: field.id, patch: { name: event.target.value } })
                      }
                    />
                  </td>
                  <td>
                    <select
                      className="lm-localvars__input"
                      value={field.type}
                      disabled={locked}
                      aria-label={`字段 ${field.name} 类型`}
                      onChange={(event) =>
                        projectStore.dispatch({ type: 'type/updateField', typeId: def.id, fieldId: field.id, patch: { type: event.target.value } })
                      }
                    >
                      {ELEMENTARY.map((type) => (
                        <option key={type} value={type}>
                          {type}
                        </option>
                      ))}
                      {udtNames
                        .filter((name) => name.toUpperCase() !== def.name.toUpperCase())
                        .map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                    </select>
                  </td>
                  <td className="lm-localvars__array">
                    {field.array ? (
                      <>
                        <input
                          type="number"
                          className="lm-localvars__input lm-localvars__input--num"
                          value={field.array.lower}
                          disabled={locked}
                          aria-label={`字段 ${field.name} 下界`}
                          onChange={(event) =>
                            projectStore.dispatch({
                              type: 'type/updateField',
                              typeId: def.id,
                              fieldId: field.id,
                              patch: { array: { lower: Number(event.target.value) || 0, upper: field.array!.upper } },
                            })
                          }
                        />
                        <span>..</span>
                        <input
                          type="number"
                          className="lm-localvars__input lm-localvars__input--num"
                          value={field.array.upper}
                          disabled={locked}
                          aria-label={`字段 ${field.name} 上界`}
                          onChange={(event) =>
                            projectStore.dispatch({
                              type: 'type/updateField',
                              typeId: def.id,
                              fieldId: field.id,
                              patch: { array: { lower: field.array!.lower, upper: Number(event.target.value) || 0 } },
                            })
                          }
                        />
                      </>
                    ) : null}
                    <button
                      type="button"
                      className="lm-localvars__mini"
                      disabled={locked}
                      onClick={() =>
                        projectStore.dispatch({
                          type: 'type/updateField',
                          typeId: def.id,
                          fieldId: field.id,
                          patch: { array: field.array ? undefined : { lower: 0, upper: 3 } },
                        })
                      }
                    >
                      {field.array ? '取消数组' : '设为数组'}
                    </button>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="lm-localvars__remove"
                      disabled={locked}
                      onClick={() => projectStore.dispatch({ type: 'type/deleteField', typeId: def.id, fieldId: field.id })}
                    >
                      删除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="lm-localvars__type-foot">END_STRUCT</div>
        </div>
      ))}
      <button
        type="button"
        className="lm-localvars__add"
        disabled={locked}
        data-testid="udt-add"
        onClick={() => projectStore.dispatch({ type: 'type/add' })}
      >
        ＋ 新增 TYPE
      </button>
    </details>
  );

  return (
    <div className="lm-localvars" data-pou-name={pou.name}>
      <div className="lm-localvars__head">
        <span className="lm-localvars__title">
          局部变量 · {pou.name}（{POU_KIND_LABELS[pou.kind]}）
        </span>
        <span className="lm-localvars__hint">
          局部变量不占 I/Q/M 地址；数组 / UDT 存放在实例区，路径形如 <code>{pou.name}.变量[3].字段</code>
        </span>
      </div>

      {typeEditor}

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
                ? '暂无静态变量；需要跨扫描保持的中间量、数组 / UDT 或功能块实例请加在这里'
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
                  <th>数组 / 说明</th>
                  <th aria-label="操作" />
                </tr>
              </thead>
              <tbody>
                {variables.map((variable) => {
                  const instance = isInstanceType(variable.type);
                  const isArray = Boolean(variable.array);
                  const rows = expanded.has(variable.id) ? treeRows(variable) : [];
                  const canExpand = (types.has(variable.type.toUpperCase()) || isArray) && !instance;
                  return (
                    <Fragment key={variable.id}>
                      <tr data-var-name={variable.name} data-var-type={variable.type}>
                        <td>
                          {canExpand ? (
                            <button
                              type="button"
                              className="lm-localvars__expand"
                              aria-expanded={expanded.has(variable.id)}
                              title="展开数组元素 / UDT 字段"
                              onClick={() => toggle(variable.id)}
                            >
                              {expanded.has(variable.id) ? '▾' : '▸'}
                            </button>
                          ) : null}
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
                            {!ELEMENTARY.includes(variable.type) && !BUILTIN_FB_NAMES.includes(variable.type) && !userFbs.includes(variable.type) && !udtNames.includes(variable.type) ? (
                              <option value={variable.type}>{variable.type}</option>
                            ) : null}
                            {ELEMENTARY.map((type) => (
                              <option key={type} value={type}>
                                {type}
                              </option>
                            ))}
                            {udtNames.length > 0 ? (
                              <optgroup label="项目 TYPE（UDT）">
                                {udtNames.map((type) => (
                                  <option key={type} value={type}>
                                    {type}
                                  </option>
                                ))}
                              </optgroup>
                            ) : null}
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
                        <td className="lm-localvars__array">
                          {isArray ? (
                            <>
                              <span className="lm-localvars__array-tag">ARRAY</span>
                              <input
                                type="number"
                                className="lm-localvars__input lm-localvars__input--num"
                                value={variable.array!.lower}
                                disabled={locked}
                                aria-label={`${variable.name} 数组下界`}
                                onChange={(event) =>
                                  update(variable, { array: { lower: Number(event.target.value) || 0, upper: variable.array!.upper } })
                                }
                              />
                              <span>..</span>
                              <input
                                type="number"
                                className="lm-localvars__input lm-localvars__input--num"
                                value={variable.array!.upper}
                                disabled={locked}
                                aria-label={`${variable.name} 数组上界`}
                                onChange={(event) =>
                                  update(variable, { array: { lower: variable.array!.lower, upper: Number(event.target.value) || 0 } })
                                }
                              />
                            </>
                          ) : instance ? (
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
                          {!instance ? (
                            <button
                              type="button"
                              className="lm-localvars__mini"
                              disabled={locked}
                              onClick={() => update(variable, { array: isArray ? undefined : { lower: 0, upper: 3 } })}
                            >
                              {isArray ? '取消数组' : '设为数组'}
                            </button>
                          ) : null}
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
                      {rows.map((row: FieldRow) => (
                        <tr key={`${variable.id}-${row.key}`} className="lm-localvars__fieldrow" data-field-path={row.key}>
                          <td>
                            <span className="lm-localvars__fieldname" style={{ paddingLeft: `${row.depth * 14}px` }}>
                              {row.label}
                            </span>
                          </td>
                          <td className="lm-localvars__fieldtype">{row.type}</td>
                          <td>
                            <span className="lm-value">{formatValue(fbFields?.[row.fieldIndex] ?? 0, row.type === 'TIME' ? 'TIME' : row.type === 'BOOL' ? 'BOOL' : 'INT')}</span>
                          </td>
                          <td />
                        </tr>
                      ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      ))}
      <p className="lm-localvars__foot">
        VAR_INPUT / VAR_OUTPUT 会成为 FB 的引脚（CALL 元件里绑定）；VAR_TEMP 每次调用清零，不能声明为数组 / UDT。
      </p>
    </div>
  );
}

export default LocalVariableTable;
