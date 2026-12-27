// 全部内置力量训练动作的推荐训练数据（第一版基准值）。
// 原则：推荐值只是训练参考，不是强制目标；正式训练记录的是实际重量与次数，与这里完全分开。
// 范围随内置预设和器械库更新。
// 规则：
//   - 次数范围用 repMin / repMax；普通次数 unit 为 'reps'，计时动作 unit 为 'seconds'。
//   - 每侧计数不另建体系，直接读 presets.json 现有的 perSide 字段（见 recommendationText）。
//   - 没有可靠依据的动作写 null，界面显示「暂无推荐次数」，不为了填满而编造。
//   - 器械别名一律走 core/movements.js 的 canonicalMovementId() 归一化，同一动作只有一套推荐值。

import { PRESETS, canonicalMovementId, isPerSide } from '../core/movements.js'

export const MOVEMENT_RECOMMENDATIONS = {
  ...Object.fromEntries(PRESETS.filter(p => p.muscles).map(p => [
    p.id, p.timed ? { repMin: 10, repMax: 30, unit: 'seconds' }
      : p.perSide ? { repMin: 8, repMax: 12, unit: 'reps' } : null,
  ])),
  // ---------- 胸部 ----------
  'preset:bench-press': { repMin: 6, repMax: 10, unit: 'reps' },
  'preset:machine-chest-press': { repMin: 8, repMax: 12, unit: 'reps' },
  'preset:dumbbell-bench-press': { repMin: 8, repMax: 12, unit: 'reps' },
  'preset:dumbbell-incline-press': { repMin: 8, repMax: 12, unit: 'reps' },
  'preset:pec-deck-fly': { repMin: 10, repMax: 15, unit: 'reps' },
  'preset:lower-chest-fly': { repMin: 10, repMax: 15, unit: 'reps' },
  'preset:cable-fly': { repMin: 10, repMax: 15, unit: 'reps' },
  'preset:assisted-dip': { repMin: 8, repMax: 12, unit: 'reps' },
  'preset:smith-bench-press': { repMin: 6, repMax: 10, unit: 'reps' },

  // ---------- 背部 ----------
  'preset:chest-supported-row': { repMin: 8, repMax: 12, unit: 'reps' },
  'preset:dumbbell-row': { repMin: 8, repMax: 12, unit: 'reps' },
  'preset:barbell-row': { repMin: 8, repMax: 12, unit: 'reps' },
  'preset:lat-pulldown': { repMin: 8, repMax: 12, unit: 'reps' },
  'preset:seated-cable-row': { repMin: 8, repMax: 12, unit: 'reps' },
  'preset:pull-up': { repMin: 5, repMax: 10, unit: 'reps' },
  'preset:assisted-pull-up': { repMin: 8, repMax: 12, unit: 'reps' },

  // ---------- 肩部 ----------
  'preset:machine-lateral-raise': { repMin: 12, repMax: 20, unit: 'reps' },
  'preset:dumbbell-shoulder-press': { repMin: 8, repMax: 12, unit: 'reps' },
  'preset:dumbbell-lateral-raise': { repMin: 12, repMax: 20, unit: 'reps' },
  'preset:machine-reverse-fly': { repMin: 12, repMax: 20, unit: 'reps' },
  'preset:barbell-overhead-press': { repMin: 6, repMax: 10, unit: 'reps' },
  'preset:cable-lateral-raise': { repMin: 12, repMax: 20, unit: 'reps' },
  'preset:face-pull': { repMin: 12, repMax: 20, unit: 'reps' },

  // ---------- 腿部 ----------
  'preset:leg-press': { repMin: 8, repMax: 12, unit: 'reps' },
  'preset:goblet-squat': { repMin: 10, repMax: 15, unit: 'reps' },
  'preset:leg-extension': { repMin: 10, repMax: 15, unit: 'reps' },
  'preset:seated-leg-curl': { repMin: 10, repMax: 15, unit: 'reps' },
  'preset:hip-adduction': { repMin: 12, repMax: 20, unit: 'reps' },
  'preset:smith-squat': { repMin: 8, repMax: 12, unit: 'reps' },

  // ---------- 臀部及髋部 ----------
  'preset:dumbbell-romanian-deadlift': { repMin: 8, repMax: 12, unit: 'reps' },
  'preset:hip-abduction': { repMin: 12, repMax: 20, unit: 'reps' },
  'preset:smith-romanian-deadlift': { repMin: 8, repMax: 12, unit: 'reps' },

  // ---------- 手臂 ----------
  'preset:machine-curl': { repMin: 10, repMax: 15, unit: 'reps' },
  'preset:barbell-curl': { repMin: 8, repMax: 12, unit: 'reps' },
  'preset:hammer-curl': { repMin: 10, repMax: 15, unit: 'reps' },
  'preset:dumbbell-extension': { repMin: 10, repMax: 15, unit: 'reps' },
  'preset:dumbbell-curl': { repMin: 10, repMax: 15, unit: 'reps' },
  'preset:triceps-pushdown': { repMin: 10, repMax: 15, unit: 'reps' },

  // ---------- 核心 ----------
  'preset:dead-bug': { repMin: 8, repMax: 12, unit: 'reps' },
  'preset:plank': { repMin: 20, repMax: 45, unit: 'seconds' },
  'preset:bird-dog': { repMin: 8, repMax: 12, unit: 'reps' },
  // 「核心训练」是一个泛化占位动作，没有对应的具体执行方式，不给推荐次数。
  'preset:core-training': null,

  // ---------- 独立器械动作（只有器械自身动作、没有对应预设） ----------
  'equipment:eq-09': { repMin: 10, repMax: 15, unit: 'reps' },
  'equipment:eq-11': { repMin: 8, repMax: 12, unit: 'reps' },
  'equipment:eq-41': { repMin: 10, repMax: 15, unit: 'reps' },
  'equipment:eq-02': { repMin: 10, repMax: 15, unit: 'reps' },
  'equipment:eq-12': { repMin: 10, repMax: 20, unit: 'reps' },
  'equipment:eq-24': { repMin: 8, repMax: 12, unit: 'reps' },
  'equipment:eq-25': { repMin: 8, repMax: 12, unit: 'reps' },
  'equipment:eq-38': { repMin: 8, repMax: 12, unit: 'reps' },
  'equipment:eq-16': { repMin: 8, repMax: 12, unit: 'reps' },
  // 「臀部深蹲」器械型号待核、动作轨迹不明确，暂不给推荐次数。
  'equipment:eq-18': null,
  'equipment:eq-37': { repMin: 8, repMax: 12, unit: 'reps' },
  'equipment:eq-33b': { repMin: 10, repMax: 15, unit: 'reps' },
}

// The table retains original definitions, while the lookup uses the same
// canonical identity as plans. Approved trial aliases keep their old advice.
const RECOMMENDATIONS_BY_ID = Object.fromEntries(Object.entries(MOVEMENT_RECOMMENDATIONS).map(([id, value]) => [canonicalMovementId(id), value]))

export const NO_RECOMMENDATION_TEXT = '暂无推荐次数'

/**
 * 某个动作的推荐数据；没有推荐值（显式 null、没登记的自定义动作、非法 id）一律返回 null。
 * 器械别名先经 canonicalMovementId() 归一化，equipment:eq-29 与 preset:bench-press 拿到的是同一份数据。
 */
export function recommendationFor(movementId) {
  const id = canonicalMovementId(movementId)
  if (typeof id !== 'string' || !id) return null
  if (Object.hasOwn(RECOMMENDATIONS_BY_ID, id)) return RECOMMENDATIONS_BY_ID[id]
  // The release scope is bound after module load and can change on logout.
  // Match only an existing explicitly canonicalized recommendation.
  const source = Object.keys(MOVEMENT_RECOMMENDATIONS).find(raw => canonicalMovementId(raw) === id)
  return source ? MOVEMENT_RECOMMENDATIONS[source] : null
}

/**
 * 推荐次数的展示文本：「6–10 次」「每侧 8–12 次」「20–45 秒」「暂无推荐次数」。
 * 每侧与计时都由现有数据决定：perSide 读 presets.json，秒数读这里的 unit。
 */
export function recommendationText(movementId) {
  const recommendation = recommendationFor(movementId)
  if (!recommendation) return NO_RECOMMENDATION_TEXT
  const range = `${recommendation.repMin}–${recommendation.repMax}`
  if (recommendation.unit === 'seconds') return `${range} 秒`
  return isPerSide(movementId) ? `每侧 ${range} 次` : `${range} 次`
}
