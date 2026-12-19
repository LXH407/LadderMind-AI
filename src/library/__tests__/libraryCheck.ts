/**
 * 功能块库检查（无测试框架）：由 `scripts/compiler-check.mjs` 打包 `compile.test.ts` 后一起跑。
 *
 * 覆盖：导出 → 解析 → 安装 → 编译 → 删除定义（E8001）→ 改内容（W8003）→
 * 依赖未就绪（W8001）→ 版本号非法（W8002）→ 同名冲突（版本 / 内容）。
 */
import type { LadderProject, LibraryFile } from '../../types';
import { getPous, withPous } from '../../project/pous';
import { buildProjectFile } from '../../project/schema';
import { compileProject } from '../../compiler';
import { validateProject } from '../../utils/validate';
import { fbMotorRev } from '../../templates/fbMotorRev';
import { buildLibrary } from '../build';
import { parseLibrary, parseLibraryText, buildLibraryBundle } from '../parse';
import { applyLibraryToProject, findConflict, toInstalledLibrary } from '../install';
import { libraryDiagnostics } from '../diagnostics';
import { bumpPatch, compareVersions, isValidVersion } from '../version';

export interface LibraryAssertion {
  name: string;
  passed: boolean;
  detail: string;
}

export function runLibraryChecks(): LibraryAssertion[] {
  const assertions: LibraryAssertion[] = [];
  const check = (name: string, passed: boolean, detail: string) => assertions.push({ name, passed, detail });

  const source = fbMotorRev.build();
  const built = buildLibrary({ project: source, name: 'fb-motor-lib', version: '1.0.0', installed: [] });
  check(
    '库导出：包含 FB + UDT 定义',
    built.library.fbTypes.some((fb) => fb.name === 'FB_MotorRev') && built.library.udts.length === 0,
    `FB=${built.library.fbTypes.map((fb) => fb.name).join(',')} / UDT=${built.library.udts.length} / deps=${built.library.dependencies.length}`,
  );
  check('库导出：内容指纹格式', /^fnv1a32:[0-9a-f]{8}$/.test(built.library.hash), built.library.hash);

  const text = JSON.stringify(built.library);
  const reparsed = parseLibraryText(text);
  check('库文件可解析（JSON 文本 → 库）', reparsed.ok, reparsed.ok ? `${reparsed.value.length} 个库` : reparsed.error);
  const lib: LibraryFile | null = reparsed.ok ? reparsed.value[0] : null;
  if (!lib) return assertions;

  const direct = parseLibrary(JSON.parse(text));
  check(
    '库指纹往返稳定（导出 → 解析不变）',
    direct.ok && direct.value.hash === built.library.hash,
    direct.ok ? `${direct.value.hash}` : direct.error,
  );

  const installed = [toInstalledLibrary(lib, 'import')];
  const target: LadderProject = (() => {
    const base = fbMotorRev.build();
    // 去掉 FB_MotorRev，模拟"项目里没有这个 FB，需要从库安装"
    return withPous(base, getPous(base).filter((pou) => pou.name !== 'FB_MotorRev'));
  })();
  const applied = applyLibraryToProject(target, lib, installed, { source: 'import' });
  check('库安装：合并 FB 定义并写引用', applied.ok && (applied.ok ? applied.ref.version === '1.0.0' : false), applied.ok ? `新增 ${applied.added.join(',')} / 替换 ${applied.replaced.join(',')}` : applied.error);
  if (!applied.ok) return assertions;

  const installedProject = applied.project;
  check(
    '库安装：引用 resolved + 编译 0 error',
    (installedProject.libraries ?? [])[0]?.resolved === true &&
      compileProject(installedProject).errors.every((error) => error.severity !== 'error'),
    (installedProject.libraries ?? []).map((ref) => `${ref.name}@${ref.version}`).join(','),
  );

  // 删除 FB 定义 → E8001 且阻断编译
  const removedFb = withPous(installedProject, getPous(installedProject).filter((pou) => pou.name !== 'FB_MotorRev'));
  const removedErrors = compileProject(removedFb).errors.filter((error) => error.code === 'E8001');
  check(
    '库 FB 定义被删除 → E8001 且编译失败',
    removedErrors.length === 1 && removedErrors[0].severity === 'error',
    removedErrors.map((error) => `${error.code}/${error.severity}`).join(',') || '未报错',
  );

  // 修改 FB 内容 → W8003（warning，不阻断）
  const edited = withPous(
    installedProject,
    getPous(installedProject).map((pou) => (pou.name === 'FB_MotorRev' ? { ...pou, comment: '手工改过' } : pou)),
  );
  const editWarnings = lib
    ? libraryDiagnostics(edited).filter((error) => error.code === 'W8003')
    : [];
  check(
    '库内容被修改 → W8003（warning，仍可编译）',
    editWarnings.length === 1 &&
      editWarnings[0].severity === 'warning' &&
      compileProject(edited).errors.every((error) => error.severity !== 'error'),
    editWarnings.map((error) => `${error.code}/${error.severity}`).join(',') || '未报错',
  );

  // 依赖未就绪 → W8001
  const unresolved: LadderProject = {
    ...installedProject,
    libraries: (installedProject.libraries ?? []).map((ref) => ({
      ...ref,
      resolved: false,
      dependencies: [{ name: 'base-lib', version: '0.9.0' }],
    })),
  };
  const depWarnings = compileProject(unresolved).errors.filter((error) => error.code === 'W8001');
  check(
    '库依赖未就绪 → W8001（warning）',
    depWarnings.length === 1 && depWarnings[0].severity === 'warning',
    depWarnings.map((error) => `${error.code}/${error.severity}`).join(',') || '未报错',
  );

  // 版本号非法 → W8002
  const badVersion: LadderProject = {
    ...installedProject,
    libraries: (installedProject.libraries ?? []).map((ref) => ({ ...ref, version: 'v1' })),
  };
  const versionWarnings = compileProject(badVersion).errors.filter((error) => error.code === 'W8002');
  check(
    '库版本号非法 → W8002（warning）',
    versionWarnings.length === 1 && isValidVersion('v1') === false,
    versionWarnings.map((error) => `${error.code}/${error.severity}`).join(',') || '未报错',
  );

  // 冲突
  const conflictVersion = findConflict(installed, { ...lib, version: '2.0.0' });
  check(
    '同名不同版本 → 冲突（version）',
    conflictVersion?.reason === 'version',
    conflictVersion ? `${conflictVersion.existing.version} → ${conflictVersion.incoming.version}` : '未检测到',
  );
  const conflictContent = findConflict(installed, {
    ...lib,
    fbTypes: lib.fbTypes.map((fb) => ({ ...fb, comment: '改了内容' })),
  });
  check(
    '同名同版本不同内容 → 冲突（content）',
    conflictContent?.reason === 'content',
    conflictContent?.reason ?? '未检测到',
  );
  check(
    '同名同版本同内容 → 不算冲突',
    findConflict(installed, { ...lib, description: '只是描述不同' }) === null,
    String(findConflict(installed, { ...lib, description: 'x' })),
  );
  check('另存为新版本 = PATCH + 1', bumpPatch('1.0.0') === '1.0.1' && bumpPatch('2.3.9') === '2.3.10', `${bumpPatch('1.0.0')} / ${bumpPatch('2.3.9')}`);
  check('版本比较', compareVersions('1.2.3', '1.2.10') < 0 && compareVersions('2.0.0', '1.9.9') > 0, '1.2.3<1.2.10, 2.0.0>1.9.9');

  // 覆盖安装：ref 版本跟随新库
  const overwritten = applyLibraryToProject(installedProject, { ...lib, version: '3.0.0' }, installed, { version: '3.0.0' });
  check(
    '覆盖安装：引用版本更新',
    overwritten.ok && (overwritten.project.libraries ?? []).some((ref) => ref.version === '3.0.0'),
    overwritten.ok ? (overwritten.project.libraries ?? []).map((ref) => `${ref.name}@${ref.version}`).join(',') : overwritten.error,
  );

  // 项目文件落盘 + 回读
  const file = buildProjectFile(installedProject);
  const roundTrip = validateProject(JSON.parse(JSON.stringify(file.project)));
  check(
    '项目文件包含 libraries 且可回读',
    Array.isArray(file.project.libraries) &&
      file.project.libraries!.length === 1 &&
      roundTrip.ok &&
      (roundTrip.project?.libraries ?? []).length === 1,
    `文件 ${file.project.libraries?.length ?? 0} 条 / 回读 ${roundTrip.ok ? (roundTrip.project?.libraries?.length ?? 0) : roundTrip.error}`,
  );

  // 批量导出合集
  const bundle = buildLibraryBundle([lib, { ...lib, name: 'second-lib' }], '2026-01-01T00:00:00.000Z');
  const bundleParsed = parseLibraryText(JSON.stringify(bundle));
  check(
    '导出全部：合集文件含 2 个库且可解析',
    bundleParsed.ok && bundleParsed.value.length === 2,
    bundleParsed.ok ? bundleParsed.value.map((item) => item.name).join(',') : bundleParsed.error,
  );

  // 非法输入
  const badName = parseLibrary({ ...lib, name: '1bad name' });
  const badKind = parseLibrary({ ...lib, kind: 'something-else' });
  const badFb = parseLibrary({ ...lib, fbTypes: [{ name: 'X' }] });
  check(
    '非法库文件被拒绝（名称 / kind / FB 定义）',
    !badName.ok && !badKind.ok && !badFb.ok,
    [badName.ok ? '名称未拒绝' : badName.error, badKind.ok ? 'kind 未拒绝' : badKind.error, badFb.ok ? 'FB 未拒绝' : badFb.error].join(' | '),
  );

  return assertions;
}
