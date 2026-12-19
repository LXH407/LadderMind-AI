/**
 * 多 POU 项目模型的规范化与查询（v3）。
 *
 * 不变量（全仓库唯一来源）：
 * - `project.pous` 至少一项，`pous[0]` 恒为 `PROGRAM MAIN`；
 * - `project.rungs` 是 MAIN 的梯级镜像，**与 `pous[0].rungs` 是同一个数组引用**；
 * - 所有写入都通过 `withPous()`，保证镜像不会漂移。
 *
 * 这样旧代码（规则引擎 / 旧解释引擎 / AI 上下文 / 变量表）读 `project.rungs`
 * 仍然等价于「读 MAIN 的梯级」，单 PROGRAM 项目行为与 v2 完全一致。
 */
import type { LadderProject, LocalVariable, Pou, PouKind, Rung } from '../types';
import { PROJECT_SCHEMA_VERSION } from '../types/project';
import { createId } from '../utils/id';
import { isBuiltinFbType } from '../fblib';

export const MAIN_POU_ID = 'pou:MAIN';
export const MAIN_POU_NAME = 'MAIN';

export const POU_KIND_LABELS: Record<PouKind, string> = {
  PROGRAM: '程序',
  FUNCTION_BLOCK: '功能块',
  FUNCTION: '函数',
};

export function createMainPou(rungs: Rung[]): Pou {
  return { id: MAIN_POU_ID, name: MAIN_POU_NAME, kind: 'PROGRAM', variables: [], rungs };
}

/** 新建空 POU（id / 名称由调用方决定；名称在本项目内唯一） */
export function createPou(kind: PouKind, name: string): Pou {
  return { id: createId('pou'), name, kind, variables: [], rungs: [], bodyKind: 'ld' };
}

/** POU 体语言（旧数据没有该字段时按梯形图处理） */
export function pouBodyKind(pou: Pou): 'ld' | 'st' {
  return pou.bodyKind === 'st' ? 'st' : 'ld';
}

/**
 * 用新的 POU 列表重建项目，并同步 MAIN 的梯级镜像。
 * 纯函数：不修改入参。
 */
export function withPous(project: LadderProject, pous: Pou[]): LadderProject {
  const list = pous.length > 0 ? pous : [createMainPou(project.rungs)];
  const main = list[0];
  return { ...project, pous: list, rungs: main.rungs };
}

/**
 * 规范化：补齐 `pous`、强制 `pous[0]` 为 PROGRAM、修复 MAIN 梯级镜像。
 * 已规范时返回**同一引用**，避免无意义的重渲染与重编译。
 */
export function normalizeProjectPous(project: LadderProject): LadderProject {
  const existing = project.pous;
  if (!existing || existing.length === 0) {
    return { ...project, pous: [createMainPou(project.rungs)] };
  }
  const main = existing[0];
  let nextMain: Pou = main;
  if (main.kind !== 'PROGRAM') nextMain = { ...main, kind: 'PROGRAM' };
  if (main.rungs !== project.rungs) nextMain = { ...nextMain, rungs: project.rungs };
  if (nextMain === main && existing.length > 0) return project;
  return { ...project, pous: [nextMain, ...existing.slice(1)], rungs: nextMain.rungs };
}

/** 项目内全部 POU（保证规范化，不会返回 undefined） */
export function getPous(project: LadderProject): Pou[] {
  return normalizeProjectPous(project).pous!;
}

export function mainPou(project: LadderProject): Pou {
  return getPous(project)[0];
}

/** 按 id 取 POU；找不到回退 MAIN */
export function getPou(project: LadderProject, pouId: string | null | undefined): Pou {
  const pous = getPous(project);
  if (!pouId) return pous[0];
  return pous.find((pou) => pou.id === pouId) ?? pous[0];
}

/** 按梯级 id 反查所属 POU（元件级操作只需要 rungId） */
export function findPouByRungId(project: LadderProject, rungId: string): Pou | undefined {
  return getPous(project).find((pou) => pou.rungs.some((rung) => rung.id === rungId));
}

/** 按名称取 POU（大小写不敏感；编译器解析调用目标用） */
export function findPouByName(project: LadderProject, name: string): Pou | undefined {
  const target = name.trim().toUpperCase();
  if (!target) return undefined;
  return getPous(project).find((pou) => pou.name.toUpperCase() === target);
}

/** 名称是否已被占用（大小写不敏感） */
export function isPouNameTaken(project: LadderProject, name: string, exceptId?: string): boolean {
  const target = name.trim().toUpperCase();
  return getPous(project).some((pou) => pou.id !== exceptId && pou.name.toUpperCase() === target);
}

/** 生成不重名的 POU 名称：FB_MotorRev / FB_MotorRev_2 ... */
export function nextPouName(project: LadderProject, kind: PouKind): string {
  const prefix = kind === 'FUNCTION_BLOCK' ? 'FB' : kind === 'FUNCTION' ? 'FC' : 'PROG';
  let index = 1;
  let name = `${prefix}_${index}`;
  while (isPouNameTaken(project, name)) {
    index += 1;
    name = `${prefix}_${index}`;
  }
  return name;
}

/** 局部变量默认名：避免与区内已有变量重名 */
export function nextLocalVarName(pou: Pou, base: string): string {
  const taken = new Set(pou.variables.map((variable) => variable.name.toUpperCase()));
  let name = base;
  let index = 2;
  while (taken.has(name.toUpperCase())) {
    name = `${base}${index}`;
    index += 1;
  }
  return name;
}

/** 引用某个 POU 的调用点（用于「被调用时禁止删除」判定） */
export interface PouCallSite {
  pouId: string;
  pouName: string;
  rungId: string;
  rungOrder: number;
  elementId: string;
  instance: string;
}

/**
 * 扫描全部 POU，找出对指定 FB / FUNCTION 的引用：
 * - CALL 元件的 `fbType`；
 * - 局部变量声明里 `type` 等于该 POU 名称（实例声明但尚未调用）。
 */
export function findCallSites(project: LadderProject, targetPou: Pou): PouCallSite[] {
  const sites: PouCallSite[] = [];
  const targetName = targetPou.name.toUpperCase();
  for (const pou of getPous(project)) {
    for (const rung of pou.rungs) {
      for (const element of rung.elements) {
        if (element.kind !== 'CALL' || !element.call) continue;
        if (element.call.fbType.trim().toUpperCase() !== targetName) continue;
        sites.push({
          pouId: pou.id,
          pouName: pou.name,
          rungId: rung.id,
          rungOrder: rung.order,
          elementId: element.id,
          instance: element.call.instance,
        });
      }
    }
    for (const variable of pou.variables) {
      if (variable.type.trim().toUpperCase() !== targetName) continue;
      sites.push({
        pouId: pou.id,
        pouName: pou.name,
        rungId: '',
        rungOrder: 0,
        elementId: variable.id,
        instance: variable.name,
      });
    }
  }
  return sites;
}

/** 所有 POU 的梯形图梯级（规则 / 故障盲盒扫描范围，按 POU 顺序 + 梯级序号） */
export function allPouRungs(project: LadderProject): Rung[] {
  return getPous(project).flatMap((pou) => pou.rungs);
}

/** 所有 ST 体的 POU（诊断 / 规则扫描用） */
export function stBodyPous(project: LadderProject): Pou[] {
  return getPous(project).filter((pou) => pou.bodyKind === 'st');
}

/** 重命名 FB 后同步所有引用：CALL 元件的 fbType 与局部变量声明的 type */
export function renameFbReferences(project: LadderProject, oldName: string, newName: string): LadderProject {
  const from = oldName.trim().toUpperCase();
  if (!from) return project;
  const pous = getPous(project).map((pou) => ({
    ...pou,
    variables: pou.variables.map((variable) =>
      variable.type.trim().toUpperCase() === from ? { ...variable, type: newName } : variable,
    ),
    rungs: pou.rungs.map((rung) => ({
      ...rung,
      elements: rung.elements.map((element) =>
        element.kind === 'CALL' && element.call && element.call.fbType.trim().toUpperCase() === from
          ? { ...element, call: { ...element.call, fbType: newName } }
          : element,
      ),
    })),
  }));
  return withPous(project, pous);
}

/** POU 局部变量是否声明为某个 FB 类型（内建或用户） */
export function isFbInstanceVariable(project: LadderProject, variable: LocalVariable): boolean {
  const type = variable.type.trim().toUpperCase();
  if (isBuiltinFbType(type)) return true;
  return getPous(project).some((pou) => pou.kind === 'FUNCTION_BLOCK' && pou.name.toUpperCase() === type);
}

/** 项目里所有可用 FB 类型名（内建在前，用户自定义按声明顺序） */
export function listFbTypeNames(project: LadderProject, builtinNames: string[]): string[] {
  const user = getPous(project)
    .filter((pou) => pou.kind === 'FUNCTION_BLOCK')
    .map((pou) => pou.name);
  return [...builtinNames, ...user];
}

/** 确保项目带当前模型版本号（导入 / 模板 / 迁移共用） */
export function withCurrentSchema(project: LadderProject): LadderProject {
  if (project.schemaVersion === PROJECT_SCHEMA_VERSION) return project;
  return { ...project, schemaVersion: PROJECT_SCHEMA_VERSION };
}
