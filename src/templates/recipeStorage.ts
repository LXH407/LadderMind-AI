/**
 * 示例场景：配方存储与料仓位号（数组 + UDT）。
 *
 * 结构：
 * - 项目级 `TYPE Recipe : STRUCT temp : INT; time : TIME; END_STRUCT`；
 * - `FB_Recipe`（ST 体）局部变量 `recipes : ARRAY[0..3] OF Recipe`，作为 FB 实例字段按 16B 连续布局；
 * - ST 中用运行期下标 `recipes[sel].temp` 读取配方，并演示常量下标 `buf[3]` 与全局数组 `MW20[2]`；
 * - MAIN 是梯形图，只用一个 CALL 元件调用 `recipe1 : FB_Recipe`，把配方参数输出到 QW0 / QW1 / MW0 / MW2。
 *
 * 这样既覆盖「数组 / UDT 作为 FB 字段」的推荐用法，又保留一张可编辑的梯形图主程序。
 */
import type { LadderProject, LocalVariable, Pou } from '../types';
import { buildProject } from './factory';
import { withPous } from '../project/pous';

const TEMPLATE_ID = 'recipe-storage';
const FB_NAME = 'FB_Recipe';

function local(
  id: string,
  name: string,
  section: LocalVariable['section'],
  type: string,
  array?: { lower: number; upper: number },
  comment?: string,
): LocalVariable {
  return { id, name, section, type, array, comment };
}

export const RECIPE_ST_CODE = `(* 配方存储与料仓位号：数组 + UDT + 运行期下标 *)
(* 1) 配方表初始化（每个扫描周期写入，保证确定性） *)
recipes[0].temp := 60;  recipes[0].time := T#10s;
recipes[1].temp := 75;  recipes[1].time := T#20s;
recipes[2].temp := 85;  recipes[2].time := T#30s;
recipes[3].temp := 95;  recipes[3].time := T#45s;

(* 2) 料仓位号数组：常量下标访问 *)
buf[0] := 3;  buf[1] := 6;  buf[2] := 9;  buf[3] := 12;

(* 3) 用 I 点选择配方：bit0 = X0，bit1 = X1 *)
sel := 0;
IF bit0 THEN
  sel := sel + 1;
END_IF;
IF bit1 THEN
  sel := sel + 2;
END_IF;

(* 4) 运行期下标 + UDT 字段：recipes[sel].temp / .time *)
active.temp := recipes[sel].temp;
active.time := recipes[sel].time;

(* 5) 输出：温度、时间、当前配方号、3 号料仓位号 *)
temp := active.temp;
recipeTime := active.time;
selOut := sel;
pos3 := buf[3];

(* 6) 全局数组：常量下标写 MW20[0..3]（变量表可展开） *)
MW20[0] := 1;
MW20[1] := 2;
MW20[2] := 3;
MW20[3] := 4;
`;

export const recipeStorage = {
  id: TEMPLATE_ID,
  name: '配方存储与料仓位号（数组 + UDT）',
  description: 'TYPE Recipe + ARRAY[0..3] OF Recipe（FB 字段）存储 4 组配方，按 X0/X1 选择并输出温度/时间；附带 buf[3] 与全局数组示例。',
  category: '数组与 UDT',
  highlights: [
    '项目级 TYPE Recipe（temp : INT; time : TIME）',
    'ARRAY[0..3] OF Recipe 作为 FB_Recipe 的实例字段，按 16B 字段连续布局',
    'ST 运行期下标 recipes[sel].temp 与常量下标 buf[3]',
    'MAIN 梯形图也能直接写 buf[3]（元件地址支持常量下标）',
    'MAIN 用梯形图 CALL 调用，变量表可展开数组元素 / UDT 字段树',
  ],
  build(): LadderProject {
    const base = buildProject({
      id: TEMPLATE_ID,
      templateId: TEMPLATE_ID,
      name: '配方存储与料仓位号（数组 + UDT）',
      description: '数组 + UDT 示例：按 I 点选择配方并输出参数。',
      tags: ['数组', 'UDT', '配方'],
      rungs: [
        {
          comment: 'MAIN 调用 recipe1 : FB_Recipe（X0/X1 选择配方 → QW0 温度 / QW1 时间 / MW0 配方号 / MW2 料仓位号）',
          elements: [
            {
              kind: 'CALL',
              address: '',
              call: {
                instance: 'recipe1',
                fbType: FB_NAME,
                inputs: { bit0: 'X0', bit1: 'X1' },
                outputs: { temp: 'QW0', recipeTime: 'QW1', selOut: 'MW0', pos3: 'MW2' },
              },
              comment: '实例路径 MAIN.recipe1',
            },
          ],
        },
        {
          comment: '梯形图数组元素：X2 每接通一个扫描，buf[3] := buf[3] + 1（元件地址支持 buf[3] 常量下标）',
          elements: [
            { kind: 'NO', address: 'X2' },
            { kind: 'MATH', address: '', math: { op: 'ADD', dst: 'buf[3]', a: 'buf[3]', b: '1' } },
          ],
        },
      ],
      variables: [
        { address: 'X0', name: '配方选择 bit0', comment: 'ON 时配方号 +1' },
        { address: 'X1', name: '配方选择 bit1', comment: 'ON 时配方号 +2' },
        { address: 'X2', name: '料仓计数脉冲', comment: 'ON 时 buf[3] 自增' },
        { address: 'QW0', name: '配方温度输出', type: 'INT' },
        { address: 'QW1', name: '配方时间输出（ms）', type: 'TIME' },
        { address: 'MW0', name: '当前配方号', type: 'INT' },
        { address: 'MW2', name: '3 号料仓位号', type: 'INT' },
        { address: 'MW20', name: '料仓位号数组', type: 'INT', array: { lower: 0, upper: 3 } },
      ],
    });
    const main: Pou = {
      id: base.pous?.[0]?.id ?? 'pou:MAIN',
      name: 'MAIN',
      kind: 'PROGRAM',
      variables: [
        local('recipe-main-inst', 'recipe1', 'VAR', FB_NAME, undefined, '配方 FB 实例'),
        local('recipe-main-buf', 'buf', 'VAR', 'INT', { lower: 0, upper: 7 }, '梯形图数组元素示例 buf[3]'),
      ],
      rungs: base.rungs,
      bodyKind: 'ld',
      comment: '主程序：梯形图调用 FB_Recipe',
    };
    const fb: Pou = {
      id: `pou:${FB_NAME}`,
      name: FB_NAME,
      kind: 'FUNCTION_BLOCK',
      variables: [
        local('recipe-v-bit0', 'bit0', 'VAR_INPUT', 'BOOL', undefined, '配方选择 bit0'),
        local('recipe-v-bit1', 'bit1', 'VAR_INPUT', 'BOOL', undefined, '配方选择 bit1'),
        local('recipe-v-temp', 'temp', 'VAR_OUTPUT', 'INT', undefined, '目标温度'),
        local('recipe-v-time', 'recipeTime', 'VAR_OUTPUT', 'TIME', undefined, '保温时间'),
        local('recipe-v-selout', 'selOut', 'VAR_OUTPUT', 'INT', undefined, '当前配方号'),
        local('recipe-v-pos3', 'pos3', 'VAR_OUTPUT', 'INT', undefined, '3 号料仓位号'),
        local('recipe-v-recipes', 'recipes', 'VAR', 'Recipe', { lower: 0, upper: 3 }, 'ARRAY[0..3] OF Recipe'),
        local('recipe-v-active', 'active', 'VAR', 'Recipe', undefined, '当前选中配方'),
        local('recipe-v-sel', 'sel', 'VAR', 'INT', undefined, '配方号（0..3）'),
        local('recipe-v-buf', 'buf', 'VAR', 'INT', { lower: 0, upper: 7 }, '料仓位号缓冲区'),
      ],
      rungs: [],
      bodyKind: 'st',
      stCode: RECIPE_ST_CODE,
      comment: 'ST 体：UDT 数组 + 运行期下标 + 全局数组常量下标',
    };
    return withPous(
      {
        ...base,
        types: [
          {
            id: 'udt-recipe',
            name: 'Recipe',
            comment: '配方：温度 + 时间',
            fields: [
              { id: 'udt-recipe-temp', name: 'temp', type: 'INT', comment: '目标温度' },
              { id: 'udt-recipe-time', name: 'time', type: 'TIME', comment: '保温时间' },
            ],
          },
        ],
      },
      [main, fb],
    );
  },
};
