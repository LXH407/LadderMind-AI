/**
 * 对拍差异的逐条判定（docs/vm-shadow-report.md §3 的内容源）。
 *
 * 这里是**人工结论**的代码化：每条差异都要说明"是旧引擎的错还是 VM 的错"，
 * 并给出可复核的依据（文档条款 / 微场景 id / 对拍数据）。不允许为了让对拍全绿
 * 而把错误语义带回 VM，因此这些结论不会随对拍结果自动改变。
 */
export interface SemanticNote {
  id: string;
  title: string;
  symptom: string;
  verdict: string;
  evidence: string;
}

export const OBJECTIVE_SEMANTIC_NOTES: SemanticNote[] = [
  {
    id: 'M-01',
    title: 'M 区双缓冲 → 单映像（有意的语义修正）',
    symptom:
      '同一扫描内"先写 M、后读 M"时，旧引擎读到的是上一扫描末的值（readInternal / writeInternal 双缓冲），VM 读到刚写入的值。',
    verdict:
      '旧引擎的错。工业 PLC 的内部继电器是单映像，docs/compiler-and-instruction-set.md §4.2 已把这条列为必须修正的语义债；VM 按文档实现。',
    evidence:
      '微场景 m-single-image：VM 在首个扫描就让 Q0.0 跟随刚写入的 M0，旧引擎延迟一拍；把旧求值函数的两段内存指向同一数组（legacy-m1）后，四个模板 220 扫描逐值零偏差——说明差异只来自 M 可见性，不是 VM 求值错误。',
  },
  {
    id: 'T-01',
    title: '定时器按地址键 → 实例槽（结构修正，等价性已证明）',
    symptom:
      '旧引擎用「T 地址 → 计时器」的字典保存状态；同一 T 地址被两个 TON 绑定时两个元件会互相覆盖进度。VM 改用编译期分配的实例槽，每处 TON 独占一个槽。',
    verdict:
      '旧引擎的结构缺陷。VM 的槽位化本身不改变单 TON 程序的任何数值：编译期 E2007 保证每个 T 地址只绑定一处 TON，因此两者在合法程序上完全等价。',
    evidence:
      '微场景 timer-instance-isolation：T0（1s）与 T1（3s）互不污染；重复绑定场景：编译报 E2007 且 ir=null、VM 拒绝执行（运行期不可能互相覆盖）；单 TON 模板（motor-forward-reverse / traffic-light）的 T 区差异为 0，含 TOF 的模板见 T-02。',
  },
  {
    id: 'T-02',
    title: 'TOF / TONR 的输入来自 M 时的差异（M-01 的下游）',
    symptom:
      'TOF 的输入是同一扫描内先被 SET、随后又被 RESET 的 M（例如 conveyor-tof 第 1 与第 10 梯级都写 M0）；VM 在 TOF 梯级按单映像读到 M=TRUE，重新开始断电延时并把 ET 清 0，旧引擎读到上一扫描的 M=FALSE，继续累加 ET。',
    verdict:
      '旧引擎的错（M 双缓冲的下游）。TOF / TONR 自身的 ET 与 Q 语义已由微场景 tof-off-delay、tonr-hold-reset 证明与目标语义一致，差异只来自喂给定时器的 M 值新旧。',
    evidence:
      'conveyor-tof 第 28 / 47 扫描：VM 的 T0=0ms/Q=1，旧引擎 1200ms / 1000ms 且 Q=1；换成「旧引擎 + M 单映像」参照后该模板 T 类差异 0 条。box-counting 第 122 扫描的 T0 / MW0、第 137 扫描的 C0 差异同理（M0 / M1 在同扫描被改写），参照差异同样为 0 条。',
  },
  {
    id: 'Q-01',
    title: 'Q 区双缓冲保持不变（防止"顺手改坏"）',
    symptom: '线圈写入本扫描映像、扫描末提交，触点读到上一扫描末的映像。',
    verdict: '两条路径必须完全一致，不需要修正。',
    evidence:
      '微场景 q-double-buffer：同时按下两路互锁按钮时两输出同亮一拍，VM / 旧引擎 / legacy-m1 三者一致；模板对拍里 Q 区的差异全部出现在"M 被同扫描读取"的下游梯级，把 M 换成单映像参照后 Q 区差异归零——双缓冲机制本身没有被改动。',
  },
  {
    id: 'I-01',
    title: 'I 区扫描头锁存保持不变',
    symptom: '同一扫描内所有触点读到同一份输入映像，外部写入排队到下一扫描。',
    verdict: '两条路径必须完全一致，不需要修正。',
    evidence: '微场景 i-scan-head-latch：同一输入的常开/常闭输出始终互补；模板对拍中 I 区差异数为 0。',
  },
  {
    id: 'MON-01',
    title: '监视层 elementStates：短路支路的显示补全',
    symptom:
      '并联组按文档用 JMPC 短路求值，命中后后续支路的触点指令不会执行；旧引擎则把所有支路都算一遍。',
    verdict:
      'VM 正确（执行语义不变），只是对"没有执行记录"的触点在扫描末用位值补齐监视状态，避免监视层出现"实际导通但显示断开"的假象。',
    evidence:
      '执行到的触点按当时位值记录；被短路跳过的触点用扫描末映像补齐。相对旧引擎的 elementStates 差异只出现在 M 被同扫描读取的下游梯级（conveyor r5/r6、traffic r12），换成"M 单映像"参照后逐元件差异归零。',
  },
];
