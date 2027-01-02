// A mapped station stays on its original equipment ID. Generic records may
// opt into an explicitly comparable context; old unmarked records do not
// become comparable just because their name resembles a free-weight exercise.
import { canonicalMovementId } from './movements.js'

// The original note is retained verbatim. An explicitly uncertain measurement
// is useful history, but cannot become a verified load in a new record.
export function hasUncertainLoadNote(row) {
  // Missing measurements are handled structurally by isPendingTrainingSet.
  // Old archives sometimes contain a standalone uncertainty marker; retain it,
  // but do not interpret a note about sleep, food or mood as a load warning.
  const note = typeof row?.note === 'string' ? row.note.trim() : ''
  if (!note) return false
  if (/^(?:待确认|待补|待核(?:对)?|估计|回忆(?:为)?)[。！!？?\s]*$/.test(note)) return true
  const uncertain = '(?:待确认|待补|待核(?:对)?|估计|回忆|不确定)'
  const measurement = '(?:重量|负重|计重(?:口径)?|次数|助力|时长|距离|\\d+(?:[.点]\\d+)?\\s*(?:kg|lb|公斤|千克|斤))'
  // When the note estimates sleep, time of day, or food rather than a
  // measurement, require explicit adjacency to a training field.
  return note.split(/[，。；！？,;!\n]/).some(clause => {
    if (/(睡|饮食|早餐|晚餐|心情|饭|体感|体重|身高|体脂|腰围|蛋白|饮水)/.test(clause)) {
      return new RegExp(uncertain + '\\s*(?:这次|本组|实际)?(?:重量|负重|计重|次数|助力|时长|距离)|(?:重量|负重|计重(?:口径)?|次数|助力|时长|距离)\\s*(?:为|是|还)?'+uncertain,'i').test(clause)
    }
    return new RegExp(uncertain + '[^，。；！？,;!\\n]{0,14}' + measurement + '|' + measurement + '[^，。；！？,;!\\n]{0,14}' + uncertain, 'i').test(clause)
  })
}

export const FREE_WEIGHT_CONTEXT = 'standard-free-weight'
const BARBELL = new Set(['bench-press','barbell-curl','barbell-row','barbell-overhead-press','deadlift','barbell-squat','barbell-incline-press','barbell-hip-thrust','barbell-romanian-deadlift','barbell-decline-press','barbell-close-grip-press','barbell-skull-crusher','sumo-deadlift'])
const DUMBBELL = new Set(['hammer-curl','dumbbell-extension','dumbbell-shoulder-press','dumbbell-curl','dumbbell-incline-curl','dumbbell-bench-press','dumbbell-incline-press','dumbbell-row','dumbbell-lateral-raise','goblet-squat','dumbbell-romanian-deadlift','prone-row','db-reverse','wrist','reverse-wrist','farmers-walk','suitcase-carry','dumbbell-fly','dumbbell-bulgarian-split-squat','dumbbell-front-raise','dumbbell-squat'])
const FREE_MODES = new Set(['total','plates','bar'])

export function standardFreeWeight(movementId, mode) {
  if (typeof movementId !== 'string' || !movementId.startsWith('preset:')) return false
  const slug = movementId.slice(7)
  return BARBELL.has(slug) && FREE_MODES.has(mode) || DUMBBELL.has(slug) && mode === 'dumbbell'
}

export function machineContext(label) {
  const text = typeof label === 'string' ? label.trim() : ''
  return text && [...text].length <= 40 && !/[\x00-\x1f\x7f-\x9f]/.test(text) ? 'machine:' + text : ''
}

/** Explicitly validated context for this movement and weight mode. */
export function loadContextOf(record) {
  if (record?.equipmentId) return ''
  const context = record?.loadContext
  if (context === FREE_WEIGHT_CONTEXT) return standardFreeWeight(record.movementId, record.mode) ? context : ''
  if (typeof context === 'string' && context.startsWith('machine:') && record.mode !== 'body') {
    return machineContext(context.slice(8)) === context ? context : ''
  }
  return ''
}

export const loadContextLabel = record => {
  const context = loadContextOf(record)
  return context === FREE_WEIGHT_CONTEXT ? '自由重量' : context.startsWith('machine:') ? context.slice(8) : ''
}

/** Keep old physical IDs separate from newly confirmed generic contexts. */
export const equipmentContextKey = record => record?.equipmentId ? 'equipment:' + record.equipmentId : loadContextOf(record) ? 'context:' + loadContextOf(record) : ''
export const comparableLoad = record => Boolean(record?.equipmentId || record?.mode === 'body' || loadContextOf(record))

/** Optional label choices are derived only from one's own prior records. */
export function knownMachineContexts(sets, { profileId, movementId, day }) {
  const contexts = new Map()
  for (const row of sets) {
    if (row.profileId !== profileId || canonicalMovementId(row.movementId) !== canonicalMovementId(movementId) || row.day > day) continue
    const context = loadContextOf(row)
    if (!context.startsWith('machine:')) continue
    if (!contexts.has(context) || row.day > contexts.get(context)) contexts.set(context, row.day)
  }
  return [...contexts].sort((a,b)=>b[1].localeCompare(a[1])).map(([value])=>({value,label:value.slice(8)}))
}

/** Visible weight convention; assistance is not total lifted weight. */
export const weightModeUnit = mode => ({total:'kg 总重',plates:'kg 每侧',dumbbell:'kg 每只',assisted:'kg 助力'}[mode] || '')
