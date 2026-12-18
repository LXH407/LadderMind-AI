/**
 * 十个知识点标签的讲解要点（RubricPoint）数据。
 *
 * 规则层按「同义词组命中 + 含糊标记 + 错误说法 + 事实矛盾」判定四档，
 * 这里只放数据，判定逻辑在 tutorEvaluator 中，便于单独调参。
 *
 * 说明：默认示例项目《电机正反转互锁》的引擎语义是
 * 「触点读上一扫描末的输出映像，扫描末统一刷新」（engine/memory.ts），
 * 因此「同时按下」的正确解释必须提到输出映像，而不是「PLC 并行执行」。
 */
import type { ConceptTagId, RubricPoint } from '../types/tutor';

const interlock: RubricPoint[] = [
  {
    id: 'interlock.simultaneous',
    tagId: 'interlock',
    label: '两个输出不能同时吸合',
    mustMention: [
      ['同时', '一起', '同一时间', '都'],
      ['不能', '不会', '不允许', '避免', '防止', '禁止', '不行'],
      ['吸合', '得电', '亮', '导通', '动作', '转'],
    ],
    vagueMarkers: ['互相锁住', '锁住', '锁起来', '锁死'],
    wrongPatterns: ['会一起亮', '会同时亮', '一起亮没关系', '两个都亮没问题', '都能转', '都可以转', '不用互锁'],
    correctStatement: '互锁保证两个接触器不会稳定地同时吸合：一侧得电时，另一侧的回路被对方的常闭触点切断。',
  },
  {
    id: 'interlock.consequence',
    tagId: 'interlock',
    label: '说清同时吸合的后果',
    mustMention: [['短路', '相间', '烧', '损坏', '冲击', '撞', '事故', '炸']],
    vagueMarkers: ['为了安全', '更安全', '反正不安全'],
    wrongPatterns: ['更保险', '双保险', '更可靠'],
    correctStatement: '正反转接触器同时闭合会让主回路相间短路，电机也会承受反向冲击。',
  },
  {
    id: 'interlock.implement',
    tagId: 'interlock',
    label: '说清互锁靠哪个触点实现',
    mustMention: [
      ['Y1', 'Y0', '对方', '另一个', '另一侧', '反向'],
      ['断开', '切断', '失电', '不亮', '停止', '没电', '灭'],
      ['常闭', '动断', '触点', '回路', '串联', '串在', '支路'],
    ],
    vagueMarkers: ['互相牵制', '互相制约', '互相限制', '互相卡住'],
    wrongPatterns: ['靠程序先后', '靠时间差', '靠扫描顺序就能互锁'],
    correctStatement: '互锁是把对方的常闭触点串在自己的线圈回路里：Y1 的常闭串在 Y0 回路，Y0 的常闭串在 Y1 回路。',
  },
  {
    id: 'interlock.order',
    tagId: 'interlock',
    label: '说清扫描顺序（先算哪条梯级）',
    mustMention: [
      ['扫描', '顺序', '先后', '逐条', '从上到下', '先算', '程序先'],
      ['L1', 'L2', '第一条', '第二条', '前面的', '上面的', '先亮', '先得电'],
    ],
    vagueMarkers: ['反正有互锁', '反正不会', '不知道先后'],
    wrongPatterns: ['同时算', '一起算', '并行', '同时执行', '同时计算', '同时处理', '不分先后', '没有先后'],
    correctStatement:
      'PLC 按梯级顺序扫描（L1 先于 L2），但线圈写的是本扫描的输出映像：L2 读到的 Y0 还是上一扫描末的值，所以同一扫描内两路都可能被写 1，互锁要到下一个扫描才把它们切断。',
  },
  {
    id: 'interlock.refresh',
    tagId: 'interlock',
    label: '说清输出映像与刷新时机',
    mustMention: [
      ['输出映像', '映像区', '刷新', '扫描末', '扫描结束', '输出刷新', '下一扫描'],
      ['Y0', 'Y1', '线圈', '输出', '读到', '接触器'],
    ],
    vagueMarkers: ['灯马上就亮', '写出去了就亮'],
    wrongPatterns: ['线圈一得电灯就立刻亮', '输出刷新就是重新扫描'],
    correctStatement:
      '线圈先写输出映像区，扫描末才统一刷新到 Y 区；下一扫描的触点读到的才是这一轮写进去的值，所以互锁会晚一个扫描周期生效。',
  },
];

const selfHold: RubricPoint[] = [
  {
    id: 'self-hold.hold',
    tagId: 'self-hold',
    label: '松开按钮后靠自身触点保持',
    mustMention: [
      ['松开', '松手', '放开', '放手'],
      ['保持', '继续', '还亮', '不断电', '维持'],
      ['自锁', '自身', '自己', '并联', '旁路'],
    ],
    vagueMarkers: ['自己会记住', '线圈自己供电'],
    wrongPatterns: ['靠 X0 一直按着才亮', '自锁就是定时器', '松开就灭'],
    correctStatement: '自锁是松开启动按钮后，靠线圈自己的常开触点（与启动按钮并联）继续给线圈供电。',
  },
  {
    id: 'self-hold.path',
    tagId: 'self-hold',
    label: '说清保持路径与启动条件并联',
    mustMention: [
      ['并联', '并在', '旁路', '并接'],
      ['触点', '常开', '回路', '启动条件'],
    ],
    vagueMarkers: ['反正是自己保持的'],
    wrongPatterns: ['把自锁触点串联在启动按钮上'],
    correctStatement: '保持路径是线圈自身的常开触点与启动按钮并联，所以按钮松开后电流仍能绕过按钮。',
  },
];

const noNc: RubricPoint[] = [
  {
    id: 'no-nc.logic',
    tagId: 'no-nc',
    label: '说清常开 / 常闭的动作关系',
    mustMention: [
      ['常开', '动合'],
      ['常闭', '动断'],
      ['按下', '动作', '接通', '断开', '不通'],
    ],
    vagueMarkers: ['常闭就是关着', '0 就是断开'],
    wrongPatterns: ['常闭按下才导通', '常开平时是通的'],
    correctStatement: '常开是动作才接通；常闭是平时接通、动作时断开。',
  },
  {
    id: 'no-nc.x2',
    tagId: 'no-nc',
    label: '说清 X2 未按下时的值',
    mustMention: [
      ['X2'],
      ['常闭', '动断'],
      ['1', '一', '导通', '接通', '有电'],
    ],
    vagueMarkers: ['反正是停止'],
    wrongPatterns: ['X2 是常开', 'X2 平时是 0', 'X2 平时为 0', '停止按钮接常开'],
    correctStatement: 'X2 是停止按钮，程序里用常闭触点：没按的时候它是 1（接通），按下变 0 才断开回路。',
  },
];

const stopCircuit: RubricPoint[] = [
  {
    id: 'stop-circuit.series',
    tagId: 'stop-circuit',
    label: '说清 X2 串在两条回路里',
    mustMention: [
      ['X2'],
      ['串', '串联', '接在', '回路', '主回路'],
    ],
    vagueMarkers: ['停止就是停止'],
    wrongPatterns: ['X2 只停正转', '停止只停当前方向'],
    correctStatement: 'X2 的常闭触点同时串在 L1 和 L2 的主回路里，所以两个方向都会被它切断。',
  },
  {
    id: 'stop-circuit.effect',
    tagId: 'stop-circuit',
    label: '说清停止后两个输出都失电',
    mustMention: [
      ['断开', '失电', '停止', '灭', '掉电'],
      ['两个', '都', '全部', 'Y0', 'Y1', '正反转'],
    ],
    vagueMarkers: ['停下来就行'],
    wrongPatterns: ['只停正转，反转还在转'],
    correctStatement: 'X2 断开后 L1、L2 都不导通，Y0 和 Y1 同时失电。',
  },
];

const scanCycle: RubricPoint[] = [
  {
    id: 'scan-cycle.stages',
    tagId: 'scan-cycle',
    label: '说清扫描周期的几个阶段',
    mustMention: [
      ['读输入', '采样', '输入映像'],
      ['执行', '运算', '逻辑', '程序'],
      ['刷新', '输出', '写出'],
    ],
    vagueMarkers: ['程序一直在跑'],
    wrongPatterns: ['PLC 是并行计算的', '所有梯级一起算'],
    correctStatement: '一个扫描周期依次做：读输入 → 逐梯级执行逻辑 → 扫描末刷新输出 → 收尾与下一轮。',
  },
  {
    id: 'scan-cycle.order',
    tagId: 'scan-cycle',
    label: '说清逐梯级顺序执行',
    mustMention: [
      ['逐条', '顺序', '从上到下', '依次', '按梯级'],
      ['L1', 'L2', '梯级', '前面', '上面'],
    ],
    vagueMarkers: ['反正是按顺序'],
    wrongPatterns: ['梯级顺序无所谓', '同时执行所有梯级'],
    correctStatement: '梯形图从上到下逐条执行，L1 一定在 L2 之前算完。',
  },
  {
    id: 'scan-cycle.writeback',
    tagId: 'scan-cycle',
    label: '说清本扫描写回对后续梯级的影响',
    mustMention: [
      ['写回', '映像', '本轮', '同一扫描', '本扫描'],
      ['读到', '影响', '后面', '下一', '立刻', '马上'],
    ],
    vagueMarkers: ['反正算完就知道了'],
    wrongPatterns: ['后面梯级一定读到刚写的值', '本扫描写完后面的梯级马上能看到'],
    correctStatement: '触点读的是本扫描开始时的映像；本轮写入的值要到扫描末刷新、下一扫描才被触点读到。',
  },
];

const outputRefresh: RubricPoint[] = [
  {
    id: 'output-refresh.image',
    tagId: 'output-refresh',
    label: '说清输出映像区在扫描末刷新',
    mustMention: [
      ['输出映像', '映像区', '刷新'],
      ['扫描末', '扫描结束', '统一', '最后'],
    ],
    vagueMarkers: ['输出就是直接给出去'],
    wrongPatterns: ['输出刷新就是重新扫描', '线圈一写就进 Y 区'],
    correctStatement: '线圈写的是输出映像区，扫描末才统一刷新到 Y 区（物理输出）。',
  },
  {
    id: 'output-refresh.delay',
    tagId: 'output-refresh',
    label: '说清刷新带来的一个扫描延迟',
    mustMention: [
      ['下一扫描', '下一个周期', '扫描末', '延迟', '之后'],
      ['接触器', '物理输出', '灯', '输出', '吸合'],
    ],
    vagueMarkers: ['反正马上就亮'],
    wrongPatterns: ['Y0 得电的同一瞬间接触器就吸合'],
    correctStatement: '因为是扫描末统一刷新，物理接触器要到扫描末（甚至下一个扫描）才真正动作。',
  },
];

const doubleCoil: RubricPoint[] = [
  {
    id: 'double-coil.multi',
    tagId: 'double-coil',
    label: '说清同一地址被多处驱动',
    mustMention: [
      ['同一地址', '同一个地址', '同一个线圈', 'Y0'],
      ['多个', '两个', '两处', '多次'],
      ['线圈', 'COIL', '驱动'],
    ],
    vagueMarkers: ['两个都用'],
    wrongPatterns: ['双线圈输出更保险', '两个线圈会互相叠加'],
    correctStatement: '同一个地址被多个 COIL 驱动属于错误用法，程序可读性和可维护性都会变差。',
  },
  {
    id: 'double-coil.override',
    tagId: 'double-coil',
    label: '说清同一扫描内后写覆盖先写',
    mustMention: [
      ['后写', '后面', '最后', '后面的'],
      ['覆盖', '生效', '为准', '有效'],
    ],
    vagueMarkers: ['反正是最后一个算'],
    wrongPatterns: ['谁先写谁生效', '两个线圈都会生效'],
    correctStatement: '同一扫描内后执行的 COIL 会覆盖先写的值，最终以最后一条为准。',
  },
];

const timerEnable: RubricPoint[] = [
  {
    id: 'timer-enable.condition',
    tagId: 'timer-enable',
    label: '说清 T0 的使能条件',
    mustMention: [
      ['Y0'],
      ['使能', '条件', '得电', '接通', '导通'],
    ],
    vagueMarkers: ['反正是有条件才计时'],
    wrongPatterns: ['T0 上电就开始计时', 'T0 由 X0 启动'],
    correctStatement: 'T0 的使能条件是 L3 里的 NO Y0：只有 Y0 得电，T0 才开始累计。',
  },
  {
    id: 'timer-enable.preset',
    tagId: 'timer-enable',
    label: '说清预设值与到达条件',
    mustMention: [
      ['3000', '3 秒', '3秒', '三秒'],
      ['计时', '累计', '时间到', '到达', '计满'],
    ],
    vagueMarkers: ['反正到了就亮'],
    wrongPatterns: ['T0 定了 5 秒', 'T0 是 1 秒'],
    correctStatement: 'T0 的预设是 3000ms（3 秒），使能期间累计到 3 秒时 T0 位变 1。',
  },
  {
    id: 'timer-enable.output',
    tagId: 'timer-enable',
    label: '说清 T0 到达后点亮谁',
    mustMention: [
      ['T0'],
      ['Y2', '指示灯', '点亮', '亮'],
    ],
    vagueMarkers: ['反正会亮个东西'],
    wrongPatterns: ['T0 到时间就复位 Y0', 'T0 控制正转'],
    correctStatement: 'T0 到达后只让 L4 的 Y2（运行指示灯）点亮，不会复位 Y0。',
  },
];

const timerReset: RubricPoint[] = [
  {
    id: 'timer-reset.clear',
    tagId: 'timer-reset',
    label: '说清使能断开就清零',
    mustMention: [
      ['使能', '条件', '断开', '失电', '不满足'],
      ['清零', '归零', '从 0', '从0', '复位'],
    ],
    vagueMarkers: ['反正会停'],
    wrongPatterns: ['T0 断一下会保留一半时间', 'T0 需要 RESET 指令清零'],
    correctStatement: '使能条件一断开，T0 当前值立刻清零（不需要额外 RESET 指令）。',
  },
  {
    id: 'timer-reset.restart',
    tagId: 'timer-reset',
    label: '说清再次使能从 0 重新计',
    mustMention: [
      ['重新', '下次', '再'],
      ['从 0', '从0', '重新计时', '开始', '从头'],
    ],
    vagueMarkers: ['接着上次继续'],
    wrongPatterns: ['会接着上次的时间继续计'],
    correctStatement: '再次使能时 T0 从 0 重新计时，不会接着上次的进度继续。',
  },
];

const risingEdge: RubricPoint[] = [
  {
    id: 'rising-edge.once',
    tagId: 'rising-edge',
    label: '说清上升沿只在 0→1 时有效',
    mustMention: [
      ['上升沿', '0 到 1', '0→1', '由 0 变 1', '跳变'],
      ['一个扫描', '一次', '单个扫描', '只', '仅'],
    ],
    vagueMarkers: ['上升沿就是通电'],
    wrongPatterns: ['上升沿就是一直通电', '松开时触发'],
    correctStatement: '上升沿只在信号由 0 变 1 的那一个扫描有效，之后即使保持为 1 也不再触发。',
  },
  {
    id: 'rising-edge.hold',
    tagId: 'rising-edge',
    label: '说清按住不放不会重复触发',
    mustMention: [
      ['按住', '一直按', '保持', '持续'],
      ['不会', '不', '不再'],
      ['重复', '再次', '一直触发', '重复触发'],
    ],
    vagueMarkers: ['按着就一直触发'],
    wrongPatterns: ['按住不放会一直触发'],
    correctStatement: '信号保持为 1 期间没有新的上升沿，所以按住不放不会重复触发。',
  },
];

/** 标签 → 要点清单 */
export const CONCEPT_RUBRICS: Record<ConceptTagId, RubricPoint[]> = {
  interlock,
  'self-hold': selfHold,
  'no-nc': noNc,
  'stop-circuit': stopCircuit,
  'scan-cycle': scanCycle,
  'output-refresh': outputRefresh,
  'double-coil': doubleCoil,
  'timer-enable': timerEnable,
  'timer-reset': timerReset,
  'rising-edge': risingEdge,
};

/** 该标签的结构未在图中建模时，卡片必须诚实标注 */
export const UNMODELLED_TAGS: ConceptTagId[] = ['rising-edge'];

export function getRubric(tagId: ConceptTagId): RubricPoint[] {
  return CONCEPT_RUBRICS[tagId] ?? [];
}
