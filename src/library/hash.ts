/**
 * 库内容指纹。
 *
 * 规则（docs/compiler-and-instruction-set.md §7.2）：
 * - 覆盖 `kind / formatVersion / name / version / dependencies / fbTypes / udts`；
 * - **不覆盖** `hash`（自身）与 `createdAt`（导出时间），所以同一内容反复导出得到同一指纹；
 * - 元素与梯级的 `id` 不参与：id 是项目内分配的，重新安装后会重排；
 * - 名称与类型名统一大写比较，避免 `FB_Motor` / `fb_motor` 被判成两个库内容。
 *
 * 这样"同名同版本但内容不同"可以被准确识别为冲突，"安装后被手工改过"也能被诊断出来。
 */
import type { LadderElement, LibraryDependency, LibraryFbDef, LibraryFile, LibraryUdtDef, Rung } from '../types';
import { hashOf } from '../ir/serialize';
import { LIBRARY_FORMAT_VERSION, LIBRARY_KIND } from '../types/library';

/** 元件投影：去掉 id，只保留语义字段（地址 / 符号统一大写：IEC 标识符大小写不敏感） */
function canonicalElement(element: LadderElement): unknown[] {
  return [
    element.kind,
    element.address.toUpperCase(),
    element.label ?? null,
    element.presetMs ?? null,
    element.resetInput ?? null,
    element.counter ? [element.counter.preset, String(element.counter.reset).toUpperCase()] : null,
    element.compare
      ? [element.compare.op, element.compare.left.toUpperCase(), element.compare.right.toUpperCase()]
      : null,
    element.math
      ? [element.math.op, element.math.dst.toUpperCase(), element.math.a.toUpperCase(), element.math.b.toUpperCase()]
      : null,
    element.pid
      ? [
          element.pid.kp,
          element.pid.ki,
          element.pid.kd,
          element.pid.sampleMs,
          element.pid.outMin,
          element.pid.outMax,
          element.pid.pv.toUpperCase(),
          element.pid.sp.toUpperCase(),
          element.pid.mv.toUpperCase(),
          element.pid.autoInput.toUpperCase(),
          element.pid.manual.toUpperCase(),
        ]
      : null,
    element.call
      ? [
          element.call.instance.toUpperCase(),
          element.call.fbType.toUpperCase(),
          Object.keys(element.call.inputs)
            .sort()
            .map((key) => [key.toUpperCase(), element.call!.inputs[key].toUpperCase()]),
          Object.keys(element.call.outputs)
            .sort()
            .map((key) => [key.toUpperCase(), element.call!.outputs[key].toUpperCase()]),
        ]
      : null,
    element.group ?? null,
    element.parallelGroup ?? null,
    element.parallelBranch ?? null,
    element.interlock
      ? [element.interlock.targetAddress.toUpperCase(), element.interlock.note]
      : null,
    element.comment ?? null,
  ];
}

/** 梯级投影：去掉 id，顺序按 order 保留 */
function canonicalRung(rung: Rung): unknown[] {
  return [rung.order, rung.comment, rung.disabled === true, rung.elements.map(canonicalElement)];
}

/** FB 定义投影 */
export function canonicalFb(def: LibraryFbDef): unknown {
  return {
    name: def.name.trim().toUpperCase(),
    bodyKind: def.bodyKind === 'st' ? 'st' : 'ld',
    // ST 体参与指纹：改 ST 源码就是改库内容
    stCode: def.bodyKind === 'st' ? (def.stCode ?? '') : '',
    returnType: (def.returnType ?? '').toUpperCase(),
    comment: def.comment ?? '',
    variables: [...def.variables]
      .map((variable) => [
        variable.name.toUpperCase(),
        variable.section,
        variable.type.toUpperCase(),
        variable.array ? [variable.array.lower, variable.array.upper] : null,
        variable.initial ?? null,
      ])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
    rungs: def.rungs.map(canonicalRung),
  };
}

/** UDT 定义投影 */
export function canonicalUdt(def: LibraryUdtDef): unknown {
  return {
    name: def.name.trim().toUpperCase(),
    comment: def.comment ?? '',
    fields: def.fields.map((field) => [
      field.name.toUpperCase(),
      field.type.toUpperCase(),
      field.array ? [field.array.lower, field.array.upper] : null,
    ]),
  };
}

export interface LibraryHashInput {
  name: string;
  version: string;
  dependencies: LibraryDependency[];
  fbTypes: LibraryFbDef[];
  udts: LibraryUdtDef[];
}

/** 计算库内容指纹（`fnv1a32:xxxxxxxx`） */
export function libraryContentHash(input: LibraryHashInput): string {
  const payload = {
    kind: LIBRARY_KIND,
    formatVersion: LIBRARY_FORMAT_VERSION,
    name: input.name.trim().toUpperCase(),
    version: input.version.trim(),
    dependencies: [...input.dependencies]
      .map((dep) => [dep.name.trim().toUpperCase(), dep.version.trim()])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
    fbTypes: [...input.fbTypes]
      .map(canonicalFb)
      .sort((left, right) => String((left as { name: string }).name).localeCompare(String((right as { name: string }).name))),
    udts: [...input.udts]
      .map(canonicalUdt)
      .sort((left, right) => String((left as { name: string }).name).localeCompare(String((right as { name: string }).name))),
  };
  return `fnv1a32:${hashOf(payload)}`;
}

/** 库文件指纹（忽略文件里的 hash / createdAt 字段） */
export function libraryFileHash(lib: LibraryFile): string {
  return libraryContentHash({
    name: lib.name,
    version: lib.version,
    dependencies: lib.dependencies,
    fbTypes: lib.fbTypes,
    udts: lib.udts,
  });
}

/** 项目里"当前实际内容"的库指纹：与安装时记录的 hash 对比，判断定义是否被改过 */
export function projectLibraryHash(
  ref: { name: string; version: string; dependencies: LibraryDependency[] },
  fbTypes: LibraryFbDef[],
  udts: LibraryUdtDef[],
): string {
  return libraryContentHash({
    name: ref.name,
    version: ref.version,
    dependencies: ref.dependencies,
    fbTypes,
    udts,
  });
}
