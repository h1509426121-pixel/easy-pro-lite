// 单日计划编辑：草稿与源日期/方案绑定，比较日期或云同步不能悄悄覆盖修改。
import { dayOfWeek, targetSets, uniqueDayMoves } from './plans.js'
import { NO_RECOMMENDATION_TEXT, recommendationText } from '../data/movementRecommendations.js'

const normalizedDay = (scheme, weekday) => {
  const day = dayOfWeek(scheme, weekday)
  return { ...day, moves: uniqueDayMoves(day.moves) }
}

export function startPlanDraft(scheme, weekday, profileId, { startTraining = false } = {}) {
  if (!scheme || !Number.isInteger(weekday) || weekday < 1 || weekday > 7) return null
  const base = structuredClone(normalizedDay(scheme, weekday))
  return { schemeId: scheme.id, profileId, weekday, base, startTraining, day: { ...structuredClone(base), ...(startTraining ? { isFreeDay: false } : {}) } }
}

export const planDraftDirty = (draft) => Boolean(draft && JSON.stringify(draft.day) !== JSON.stringify(draft.base))

// 初次打开编辑器时预览训练日，不代表用户修改了计划。恢复到起始/已保存状态也不拦退出。
export const planDraftHasEdits = (draft) => planDraftDirty(draft) &&
  !(draft.startTraining && JSON.stringify(draft.day) === JSON.stringify({ ...draft.base, isFreeDay: false }))

// 保存时允许其他天或其他记录更新，但当前计划日、所属方案和训练人必须仍然匹配。
export const planDraftMatches = (draft, scheme, profileId) => Boolean(draft && scheme && draft.profileId === profileId && draft.schemeId === scheme.id
  && JSON.stringify(draft.base) === JSON.stringify(normalizedDay(scheme, draft.weekday)))

export const planGroupTotal = (day) => day?.isFreeDay ? 0 : (day?.moves || []).reduce((sum, move) => sum + (targetSets(move) || 0), 0)

// 已有计划的真实次数优先；推荐次数只作为未填写的参考，绝不写入目标。
export function planEditorReps(move) {
  const [main] = String(move.target ?? '').split('（')
  const reps = main.trim().replace(/^\d+\s*组\s*(?:×\s*)?/, '').trim()
  if (reps) return { text: reps, recommended: false }
  const recommendation = recommendationText(move.id)
  return recommendation === NO_RECOMMENDATION_TEXT ? null : { text: recommendation, recommended: true }
}
