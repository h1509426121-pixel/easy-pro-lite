// 提取自 ref-assets/legacy-plans-reference.js：仅保留 he / yu / balanced / blank 与共同周的日模板数据。
// 日键为 1–7（周一至周日），结构沿用旧版：{ title, category, note, moves, isFreeDay }。
// 模板按旧版 templates 原文录入，未套用旧版运行时对目标组数的改写。

// 已保存的旧模板备注可能与编辑后的动作和组数冲突。仅识别已知原文（忽略空白），
// 不按关键词删用户的自定义内容，也不改动云端/历史计划数据。
const legacyNoteKey = (note) => String(note ?? '').replace(/\s+/g, '')
const LEGACY_PLAN_NOTES = new Set([
  '周一下肢共同轮换前 3 项，随后独立练提踵与平板支撑（共 9 正式组）。',
  '推拉协同（卧推可按目标稳步进阶），组间轮换高位下拉与胸托划船，最后补 1 组器械夹胸（共 9 组）。',
  '今天不排固定任务，歇着、散步或随便动动都行；要记录用下面的入口。',
  '同周一间隔 72 小时再次刺激下肢后链与臀部，收尾提踵与鸟狗式稳固核心与腰部（共 9 组）。',
  '周二胸背隔 72 小时迎第二次卧推，轮换绳索划船与侧平举，收尾补后束与锤式弯举（共 9 组）。',
  '今天不排项目，歇着、加练或随便动动都行；要记录用下面三个入口。',
  '将提踵换为坐姿髋外展',
].map(legacyNoteKey))

export const displayPlanNote = (note) => LEGACY_PLAN_NOTES.has(legacyNoteKey(note)) ? '' : String(note ?? '')

const HE_DAYS = {
  1: {
    title: '下肢A：臀腿＋核心',
    category: '腿',
    note: '',
    moves: [
      { id: 'preset:leg-press', name: '倒蹬', target: '2 组 × 10–12 次', group: 'shared' },
      { id: 'preset:seated-leg-curl', name: '坐姿腿弯举', target: '2 组 × 10–15 次', group: 'shared' },
      { id: 'equipment:eq-16', name: '器械臀桥', target: '2 组 × 10–15 次', group: 'shared' },
      { id: 'equipment:eq-12', name: '提踵', target: '2 组 × 12–15 次', group: 'solo' },
      { id: 'preset:plank', name: '平板支撑', target: '1 组 × 30–45 秒', group: 'solo' },
    ],
    isFreeDay: false,
  },
  2: {
    title: '上肢A：胸部＋背部',
    category: '胸',
    note: '',
    moves: [
      { id: 'preset:bench-press', name: '平板杠铃卧推', target: '3 组 × 8–12 次（保留约 3 次余力）', group: 'shared' },
      { id: 'preset:lat-pulldown', name: '高位下拉', target: '3 组 × 10–12 次', group: 'shared' },
      { id: 'preset:chest-supported-row', name: '胸托划船', target: '2 组 × 10–12 次', group: 'shared' },
      { id: 'preset:pec-deck-fly', name: '器械夹胸', target: '1 组 × 12–15 次', group: 'solo' },
    ],
    isFreeDay: false,
  },
  3: {
    title: '自由日',
    category: '休息',
    note: '',
    moves: [],
    isFreeDay: true,
  },
  4: {
    title: '下肢B：臀腿后链＋核心',
    category: '腿',
    note: '',
    moves: [
      { id: 'preset:leg-press', name: '倒蹬', target: '2 组 × 10–12 次', group: 'shared' },
      { id: 'preset:seated-leg-curl', name: '坐姿腿弯举', target: '2 组 × 10–15 次', group: 'shared' },
      { id: 'equipment:eq-16', name: '器械臀桥', target: '2 组 × 10–15 次', group: 'shared' },
      { id: 'equipment:eq-12', name: '提踵', target: '1 组 × 12–15 次', group: 'solo' },
      { id: 'preset:bird-dog', name: '鸟狗式', target: '2 组 × 每侧 10 次', group: 'solo' },
    ],
    isFreeDay: false,
  },
  5: {
    title: '上肢B：胸背＋肩部＋手臂',
    category: '胸',
    note: '',
    moves: [
      { id: 'preset:bench-press', name: '平板杠铃卧推', target: '3 组 × 8–12 次', group: 'shared' },
      { id: 'preset:seated-cable-row', name: '坐姿绳索划船', target: '2 组 × 10–12 次', group: 'shared' },
      { id: 'preset:cable-lateral-raise', name: '绳索侧平举', target: '2 组 × 12–15 次', group: 'shared' },
      { id: 'preset:machine-reverse-fly', name: '反向飞鸟', target: '1 组 × 12–15 次', group: 'solo' },
      { id: 'preset:hammer-curl', name: '哑铃锤式弯举', target: '1 组 × 10–12 次', group: 'solo' },
    ],
    isFreeDay: false,
  },
  6: {
    title: '自由日',
    category: '休息',
    note: '',
    moves: [],
    isFreeDay: true,
  },
  7: {
    title: '自由日',
    category: '休息',
    note: '',
    moves: [],
    isFreeDay: true,
  },
}

const BALANCED_DAYS = {
  1: {
    title: '下肢A：臀腿＋核心',
    category: '腿',
    note: '',
    moves: [
      { id: 'preset:leg-press', name: '倒蹬', target: '3 组 × 10–12 次', group: 'shared' },
      { id: 'preset:seated-leg-curl', name: '坐姿腿弯举', target: '3 组 × 10–15 次', group: 'shared' },
      { id: 'equipment:eq-16', name: '器械臀桥', target: '3 组 × 10–15 次', group: 'shared' },
      { id: 'preset:crunch', name: '卷腹', target: '3 组 × 10–15 次', group: 'shared' },
    ],
    isFreeDay: false,
  },
  2: {
    title: '上肢A：胸部＋背部',
    category: '胸',
    note: '',
    moves: [
      { id: 'preset:bench-press', name: '平板杠铃卧推', target: '3 组 × 8–12 次', group: 'shared', altId: 'preset:machine-chest-press', altName: '坐姿器械推胸' },
      { id: 'preset:lat-pulldown', name: '高位下拉', target: '3 组 × 10–12 次', group: 'shared' },
      { id: 'preset:chest-supported-row', name: '胸托划船', target: '3 组 × 10–12 次', group: 'shared' },
    ],
    isFreeDay: false,
  },
  3: { title: '自由安排', category: '休息', note: '', moves: [], isFreeDay: true },
  4: {
    title: '下肢B：臀腿后链＋核心',
    category: '腿',
    note: '',
    moves: [
      { id: 'preset:leg-press', name: '倒蹬', target: '3 组 × 10–12 次', group: 'shared' },
      { id: 'preset:seated-leg-curl', name: '坐姿腿弯举', target: '3 组 × 10–15 次', group: 'shared' },
      { id: 'equipment:eq-16', name: '器械臀桥', target: '3 组 × 10–15 次', group: 'shared' },
      { id: 'preset:crunch', name: '卷腹', target: '3 组 × 10–15 次', group: 'shared' },
    ],
    isFreeDay: false,
  },
  5: {
    title: '上肢B：胸背＋肩部＋手臂',
    category: '肩',
    note: '',
    moves: [
      { id: 'preset:bench-press', name: '平板杠铃卧推', target: '3 组 × 8–12 次', group: 'shared', altId: 'preset:machine-chest-press', altName: '坐姿器械推胸' },
      { id: 'preset:seated-cable-row', name: '坐姿绳索划船', target: '3 组 × 10–12 次', group: 'shared' },
      { id: 'preset:cable-lateral-raise', name: '绳索侧平举', target: '3 组 × 12–15 次', group: 'shared' },
      { id: 'preset:machine-reverse-fly', name: '反向飞鸟', target: '3 组 × 12–15 次', group: 'shared' },
    ],
    isFreeDay: false,
  },
  6: { title: '自由安排', category: '休息', note: '', moves: [], isFreeDay: true },
  7: { title: '自由安排', category: '休息', note: '', moves: [], isFreeDay: true },
}

// A new generic plan is a distinct template; never edit legacy plans or imply
// that a fixed machine's previous weights are equivalent to a different movement.
const GENERIC_BALANCED_DAYS = Object.fromEntries(Object.entries(BALANCED_DAYS).map(([day, plan]) => [
  day, {
    ...plan,
    note: '',
    moves: plan.moves.map(({ group, pointId, ...move }) => move.id === 'equipment:eq-16'
      ? { ...move, id: 'preset:dumbbell-romanian-deadlift', name: '哑铃罗马尼亚硬拉', target: '3 组 × 10–12 次' }
      : move),
  },
]))

const BLANK_DAYS = Object.fromEntries(
  [1, 2, 3, 4, 5, 6, 7].map((w) => [w, { title: '自由安排', category: '休息', note: '', moves: [], isFreeDay: true }]),
)

const jointMove = (id, name, pointId, targetSets, reps) => ({
  id,
  name,
  pointId,
  targetSets,
  target: `${targetSets} 组 × ${reps} 次`,
  group: 'shared',
})

const jointBench = () => ({
  ...jointMove('preset:bench-press', '平板杠铃卧推', 'eq-29', 4, '8–12'),
  altId: 'preset:machine-chest-press',
  altName: '坐姿器械推胸',
})

// 共同周（2026-12-08 起）：只覆盖周二 / 周四 / 周五，其余沿用 he。
const JOINT_DAYS = {
  2: {
    title: '上肢A：胸背',
    category: '胸',
    note: '',
    isFreeDay: false,
    moves: [
      jointBench(),
      jointMove('preset:lat-pulldown', '高位下拉', 'eq-03a-2', 4, '10–12'),
      jointMove('preset:chest-supported-row', '胸托划船', 'eq-42', 3, '10–12'),
      jointMove('preset:pec-deck-fly', '器械夹胸', 'eq-05', 3, '12–15'),
    ],
  },
  4: {
    title: '下肢B：臀腿',
    category: '腿',
    note: '',
    isFreeDay: false,
    moves: [
      jointMove('equipment:eq-37', '哈克深蹲', 'eq-37', 4, '8–12'),
      jointMove('preset:seated-leg-curl', '坐姿腿弯举', 'eq-15', 4, '10–12'),
      jointMove('equipment:eq-16', '器械臀桥', 'eq-16', 4, '10–12'),
      jointMove('preset:hip-abduction', '坐姿髋外展', 'eq-21', 3, '12–15'),
    ],
  },
  5: {
    title: '上肢B：胸背肩',
    category: '胸',
    note: '',
    isFreeDay: false,
    moves: [
      jointBench(),
      jointMove('preset:seated-cable-row', '坐姿绳索划船', 'eq-03b', 4, '10–12'),
      jointMove('preset:machine-lateral-raise', '器械侧平举', 'eq-06', 3, '12–15'),
      jointMove('preset:machine-reverse-fly', '反向飞鸟', 'eq-05', 3, '12–15'),
    ],
  },
}

const cloneDays = (days) => structuredClone(days)

// he / yu 的卧推在周二、周五带器械推胸作为替代动作。
function withBenchAlt(days) {
  const out = cloneDays(days)
  for (const w of [2, 5]) {
    out[w].moves = out[w].moves.map((move) =>
      move.id === 'preset:bench-press' ? { ...move, altId: 'preset:machine-chest-press', altName: '器械推胸' } : move,
    )
  }
  return out
}

const HE = withBenchAlt(HE_DAYS)

const YU = (() => {
  const days = withBenchAlt(HE_DAYS)
  const day = days[4]
  day.moves = day.moves.map((move) =>
    move.id === 'equipment:eq-12'
      ? { id: 'preset:hip-abduction', name: '坐姿髋外展', target: '1 组 × 12–15 次', group: 'solo' }
      : move,
  )
  return days
})()

const JOINT = Object.assign(withBenchAlt(HE_DAYS), cloneDays(JOINT_DAYS))

export const TEMPLATES = {
  'generic-balanced': {
    key: 'generic-balanced',
    name: '通用四日计划',
    description: '每周练 4 天，上下肢交替',
    days: GENERIC_BALANCED_DAYS,
  },
  balanced: {
    key: 'balanced',
    name: '通用周计划',
    description: '每周四练，上下肢交替，共 45 组。',
    days: BALANCED_DAYS,
  },
  he: {
    key: 'he',
    name: '全身训练',
    description: '全身训练：兼顾卧推、下肢、核心和全身均衡。',
    days: HE,
  },
  yu: {
    key: 'yu',
    name: '臀腿训练',
    description: '臀腿与全身均衡：按实际能力选择负荷，兼顾恢复。',
    days: YU,
  },
  joint: {
    key: 'joint',
    name: '四日训练',
    description: '周二 / 周四 / 周五按共同轮换的器械与组数安排，其余沿用全身训练。',
    days: JOINT,
  },
  blank: {
    key: 'blank',
    name: '空白周计划',
    description: '自由安排：未预设固定课表，按需自由添加每日动作。',
    days: BLANK_DAYS,
  },
}

export const TEMPLATE_ORDER = ['balanced', 'blank']

export const templateList = (gymMode) => gymMode === 'generic'
  ? [TEMPLATES['generic-balanced'], { ...TEMPLATES.blank, description: '自己选训练日和动作' }]
  : TEMPLATE_ORDER.map((key) => TEMPLATES[key])

export const cloneTemplateDays = (key) => cloneDays((TEMPLATES[key] || TEMPLATES.balanced).days)

export const FREE_DAY = Object.freeze({ title: '自由安排', category: '休息', note: '', moves: [], isFreeDay: true })
