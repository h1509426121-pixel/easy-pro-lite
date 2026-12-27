import { PRESET_BY_ID, canonicalMovementId } from './movements.js'

// 只把明确同义词用于新建查重；器械关键词仅搜索，避免多用途器械被误当成某个唯一动作。
const ALIASES = {
  'preset:lower-chest-fly': ['下胸飞鸟','下胸夹胸'],
  'preset:bench-press': ['杠铃平板卧推', '平板杠铃推胸', '杠铃卧推'],
  'preset:chest-supported-row': ['胸托式划船', '胸部支撑划船'],
  'preset:leg-press': ['腿举', '腿推', '蹬腿'],
  'preset:lat-pulldown': ['高位下拉', '背阔肌下拉'],
  'preset:seated-cable-row': ['坐姿拉索划船', '坐姿钢索划船'],
  'preset:hammer-curl': ['锤式弯举', '锤式哑铃弯举', '锤举'],
  'preset:machine-chest-press': ['坐姿推胸', '器械推胸'],
  'preset:seated-leg-curl': ['坐姿腿弯', '坐姿屈腿'],
  'preset:machine-curl': ['器械二头弯举', '器械肱二头肌弯举'],
  'preset:machine-lateral-raise': ['器械侧抬举'],
  'preset:barbell-curl': ['杠铃二头弯举'],
  'preset:dumbbell-extension': ['哑铃过头臂屈伸', '哑铃颈后臂伸展'],
  'preset:dumbbell-shoulder-press': ['坐姿哑铃肩推'],
  'preset:dumbbell-curl': ['哑铃二头弯举'],
  'preset:dumbbell-bench-press': ['平板哑铃推胸'],
  'preset:dumbbell-incline-press': ['上斜哑铃推胸'],
  'preset:dumbbell-row': ['单手哑铃划船'],
  'preset:dumbbell-lateral-raise': ['哑铃侧抬举'],
  'preset:goblet-squat': ['高脚杯深蹲', '杯式深蹲'],
  'preset:dumbbell-romanian-deadlift': ['哑铃RDL', '哑铃罗马尼亚式硬拉'],
  'preset:leg-extension': ['坐姿腿伸展', '腿屈伸'],
  'preset:pec-deck-fly': ['蝴蝶机夹胸', '蝴蝶机飞鸟'],
  'preset:machine-reverse-fly': ['反向器械飞鸟', '反向夹胸', '后束飞鸟'],
  'preset:barbell-row': ['俯身杠铃划船'],
  'preset:barbell-overhead-press': ['杠铃肩推', '杠铃过顶推举'],
  'preset:cable-fly': ['绳索飞鸟', '绳索夹胸', '龙门架夹胸'],
  'preset:cable-lateral-raise': ['拉索侧平举'],
  'preset:face-pull': ['面拉', '绳索拉脸', 'Face Pull'],
  'preset:pull-up': ['自重引体向上'],
  'preset:assisted-pull-up': ['助力引体向上', '辅助引体'],
  'preset:assisted-dip': ['助力双杠臂屈伸'],
  'preset:hip-adduction': ['坐姿夹腿', '髋内收'],
  'preset:hip-abduction': ['坐姿开腿', '髋外展'],
  'preset:smith-squat': ['史密斯机深蹲'],
  'preset:smith-bench-press': ['史密斯机卧推'],
  'preset:smith-romanian-deadlift': ['史密斯RDL'],
  'preset:dead-bug': ['死虫'],
  'preset:plank': ['平板撑'],
  'preset:bird-dog': ['鸟狗'],
  'preset:triceps-pushdown': ['三头下压', '肱三头肌下压'],
}
export const movementAliases = (id, document) => ALIASES[canonicalMovementId(id, document)] || PRESET_BY_ID[canonicalMovementId(id, document)]?.aliases || []

export function movementKeywords(id) {
  const key = canonicalMovementId(id)
  return [PRESET_BY_ID[key]?.muscles, ...({
    'preset:hanging-leg-raise': ['吊单杠抬腿','抬腿','练下腹','腹肌'],
    'preset:cable-lateral-raise': ['肩中束','三角肌中束'],
    'preset:machine-reverse-fly': ['肩后束'],
    'preset:pec-deck-fly': ['蝴蝶机'],
    'equipment:eq-16': ['臀推','臀桥机'],
  }[key] || [])].filter(Boolean)
}
