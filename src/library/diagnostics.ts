/**
 * 库相关的编译诊断（不是静默降级）。
 *
 * 检查范围（只用项目内数据，保证 compileProject 仍是纯函数）：
 * - `project.libraries` 记录的 FB / UDT 定义是否还在项目里（被删掉 → error，因为调用点必然编译不过）；
 * - 记录的内容指纹与"项目里实际定义"是否一致（被改过 → warning，编译仍用实际定义）；
 * - 记录版本号是否合法（warning）；
 * - 安装时依赖是否就绪（warning）。
 *
 * 与**本地库列表**的版本比较（同名库装了别版本）属于 UI 侧的库管理面板：
 * 那里能读到 localStorage，编译器读不到，也不应该为了读它把纯函数弄脏。
 */
import type { LadderProject } from '../types';
import type { CompileError } from '../ir/types';
import { isValidVersion } from './version';
import { projectLibraryDefs } from './build';
import { projectLibraryHash } from './hash';

export function libraryDiagnostics(project: LadderProject): CompileError[] {
  const refs = project.libraries ?? [];
  if (refs.length === 0) return [];
  const errors: CompileError[] = [];
  for (const ref of refs) {
    const defs = projectLibraryDefs(project, ref.fbTypes, ref.udts);
    if (defs.missingFb.length > 0) {
      errors.push({
        code: 'E8001',
        severity: 'error',
        message: `库「${ref.name}@${ref.version}」提供的功能块 ${defs.missingFb.join(', ')} 在项目里找不到：请从库重新安装该版本，或删除引用后自行维护定义。`,
      });
    }
    if (defs.missingUdt.length > 0) {
      errors.push({
        code: 'E8002',
        severity: 'error',
        message: `库「${ref.name}@${ref.version}」提供的类型 ${defs.missingUdt.join(', ')} 在项目里找不到：请从库重新安装该版本，或改写引用该类型的变量。`,
      });
    }
    if (defs.missingFb.length === 0 && defs.missingUdt.length === 0 && ref.hash) {
      const actual = projectLibraryHash(ref, defs.fbTypes, defs.udts);
      if (actual !== ref.hash) {
        errors.push({
          code: 'W8003',
          severity: 'warning',
          message: `库「${ref.name}」记录为 ${ref.version}（指纹 ${ref.hash}），项目内实际定义指纹为 ${actual}：定义在安装后被修改过，本次编译按项目内实际定义进行；如需回到库版本请重新安装。`,
        });
      }
    }
    if (!isValidVersion(ref.version)) {
      errors.push({
        code: 'W8002',
        severity: 'warning',
        message: `库「${ref.name}」记录的版本号「${ref.version}」不是 X.Y.Z 形式：无法与本地库列表对齐，请重新导出 / 安装。`,
      });
    }
    if (!ref.resolved) {
      const deps = ref.dependencies.map((dep) => `${dep.name}@${dep.version}`).join(', ') || '(未记录)';
      errors.push({
        code: 'W8001',
        severity: 'warning',
        message: `库「${ref.name}@${ref.version}」安装时依赖未就绪：${deps}。项目内定义仍可编译；若依赖库缺失，请先安装依赖库再重新安装本库。`,
      });
    }
  }
  return errors;
}
