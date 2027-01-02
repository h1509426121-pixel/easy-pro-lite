// Canonical muscle taxonomy, movement ↔ muscle ↔ joint graph, and strict/lenient load stats.
// Covers all catalog presets without altering existing preset IDs or
// double-counting multi-muscle movements into total training sets.
import { canonicalMovementId, EQUIPMENT_BY_ID } from './movements.js'
import { normalizeSetType, normalizeRir } from './trainingMetricsMeta.js'
import { setTimeInfo } from './trainingSessionTiming.js'
import { isPendingTrainingSet } from './dataProgress.js'
import { hasUncertainLoadNote } from './loadContext.js'

export const MUSCLE_MAP_VERSION = 'muscle-map-v2'

export const MUSCLE_GROUPS = Object.freeze([
  '胸大肌',
  '背阔肌',
  '中下斜方肌',
  '上斜方肌',
  '菱形肌',
  '三角肌前束',
  '三角肌中束',
  '三角肌后束',
  '肱二头肌',
  '肱三头肌',
  '肱肌',
  '前臂',
  '股四头肌',
  '腘绳肌',
  '臀大肌',
  '臀中肌',
  '髋内收肌群',
  '髋外展肌群',
  '小腿肌群',
  '腹直肌',
  '腹斜肌',
  '竖脊肌',
  '其他',
])

const MUSCLE_SET = new Set(MUSCLE_GROUPS)

export const MUSCLE_REGION = Object.freeze({
  '胸大肌': '胸',
  '背阔肌': '背', '中下斜方肌': '背', '上斜方肌': '背', '菱形肌': '背', '竖脊肌': '背',
  '三角肌前束': '肩', '三角肌中束': '肩', '三角肌后束': '肩',
  '肱二头肌': '臂', '肱三头肌': '臂', '肱肌': '臂', '前臂': '臂',
  '股四头肌': '腿', '腘绳肌': '腿', '小腿肌群': '腿',
  '臀大肌': '臀', '臀中肌': '臀', '髋内收肌群': '臀', '髋外展肌群': '臀',
  '腹直肌': '腹', '腹斜肌': '腹',
  '其他': '其他',
})

// Anatomical joint ↔ muscle linkage so knee pain never flags chest/arms
// and bench-press decline never flags quads/hamstrings!
export const MUSCLE_JOINTS = Object.freeze({
  '胸大肌': ['肩关节', '肘关节'],
  '背阔肌': ['肩关节', '肘关节'],
  '中下斜方肌': ['肩关节', '颈部'],
  '上斜方肌': ['颈部', '肩关节'],
  '菱形肌': ['肩关节'],
  '三角肌前束': ['肩关节'],
  '三角肌中束': ['肩关节'],
  '三角肌后束': ['肩关节'],
  '肱二头肌': ['肘关节', '肩关节'],
  '肱三头肌': ['肘关节', '肩关节'],
  '肱肌': ['肘关节'],
  '前臂': ['手腕', '肘关节'],
  '股四头肌': ['膝关节', '髋部'],
  '腘绳肌': ['膝关节', '髋部'],
  '臀大肌': ['髋部', '腰部'],
  '臀中肌': ['髋部'],
  '髋内收肌群': ['髋部'],
  '髋外展肌群': ['髋部'],
  '小腿肌群': ['脚踝', '膝关节'],
  '腹直肌': ['腰部'],
  '腹斜肌': ['腰部'],
  '竖脊肌': ['腰部', '髋部'],
  '其他': [],
})

export function jointsForMuscle(muscle) {
  return MUSCLE_JOINTS[muscle] || []
}

export function musclesForJoint(joint) {
  return Object.entries(MUSCLE_JOINTS).filter(([, js]) => js.includes(joint)).map(([muscle]) => muscle)
}

const m = (primary, secondary = []) => Object.freeze({
  primary: Object.freeze(primary.filter(x => MUSCLE_SET.has(x))),
  secondary: Object.freeze(secondary.filter(x => MUSCLE_SET.has(x) && !primary.includes(x))),
})

export const PRESET_MUSCLE_MAP = Object.freeze({
  // Chest
  'preset:bench-press': m(['胸大肌'], ['肱三头肌', '三角肌前束']),
  'preset:dumbbell-bench-press': m(['胸大肌'], ['肱三头肌', '三角肌前束']),
  'preset:dumbbell-incline-press': m(['胸大肌'], ['三角肌前束', '肱三头肌']),
  'preset:barbell-incline-press': m(['胸大肌'], ['三角肌前束', '肱三头肌']),
  'preset:barbell-decline-press': m(['胸大肌'], ['肱三头肌', '三角肌前束']),
  'preset:smith-bench-press': m(['胸大肌'], ['肱三头肌', '三角肌前束']),
  'preset:smith-incline': m(['胸大肌'], ['三角肌前束', '肱三头肌']),
  'preset:machine-chest-press': m(['胸大肌'], ['三角肌前束', '肱三头肌']),
  'preset:pec-deck-fly': m(['胸大肌'], ['三角肌前束']),
  'preset:lower-chest-fly': m(['胸大肌'], ['三角肌前束']),
  'preset:cable-fly': m(['胸大肌'], ['三角肌前束']),
  'preset:low-fly': m(['胸大肌'], ['三角肌前束']),
  'preset:high-fly': m(['胸大肌'], ['三角肌前束']),
  'preset:dumbbell-fly': m(['胸大肌'], ['三角肌前束']),
  'preset:push-up': m(['胸大肌'], ['肱三头肌', '三角肌前束', '腹直肌']),
  'preset:incline-push': m(['胸大肌'], ['肱三头肌', '三角肌前束']),
  'preset:dips': m(['胸大肌', '肱三头肌'], ['三角肌前束']),
  'preset:assisted-dip': m(['胸大肌', '肱三头肌'], ['三角肌前束']),
  // Back
  'preset:lat-pulldown': m(['背阔肌'], ['肱二头肌', '前臂', '菱形肌']),
  'preset:one-pulldown': m(['背阔肌'], ['肱二头肌', '前臂']),
  'preset:straight-pulldown': m(['背阔肌'], ['肱三头肌', '腹直肌']),
  'preset:pull-up': m(['背阔肌'], ['肱二头肌', '前臂', '中下斜方肌']),
  'preset:assisted-pull-up': m(['背阔肌'], ['肱二头肌', '前臂']),
  'preset:chin-up': m(['背阔肌'], ['肱二头肌', '前臂']),
  'preset:neutral-pull': m(['背阔肌'], ['肱肌', '肱二头肌', '前臂']),
  'preset:scapular-pull': m(['中下斜方肌'], ['背阔肌', '前臂']),
  'preset:chest-supported-row': m(['背阔肌', '菱形肌', '中下斜方肌'], ['肱二头肌', '三角肌后束']),
  'preset:barbell-row': m(['背阔肌', '菱形肌', '中下斜方肌'], ['竖脊肌', '肱二头肌', '三角肌后束']),
  'preset:dumbbell-row': m(['背阔肌', '菱形肌'], ['肱二头肌', '三角肌后束', '前臂']),
  'preset:seated-cable-row': m(['背阔肌', '菱形肌', '中下斜方肌'], ['肱二头肌', '三角肌后束']),
  'preset:one-cable-row': m(['背阔肌', '菱形肌'], ['肱二头肌', '三角肌后束', '腹斜肌']),
  'preset:prone-row': m(['菱形肌', '中下斜方肌'], ['背阔肌', '三角肌后束', '肱二头肌']),
  'preset:back-extension': m(['竖脊肌'], ['臀大肌', '腘绳肌']),
  // Shoulders
  'preset:barbell-overhead-press': m(['三角肌前束', '三角肌中束'], ['肱三头肌', '上斜方肌']),
  'preset:dumbbell-shoulder-press': m(['三角肌前束', '三角肌中束'], ['肱三头肌']),
  'preset:machine-shoulder-press': m(['三角肌前束', '三角肌中束'], ['肱三头肌']),
  'preset:smith-press': m(['三角肌前束', '三角肌中束'], ['肱三头肌']),
  'preset:dumbbell-lateral-raise': m(['三角肌中束'], ['上斜方肌']),
  'preset:machine-lateral-raise': m(['三角肌中束'], ['上斜方肌']),
  'preset:cable-lateral-raise': m(['三角肌中束'], ['上斜方肌']),
  'preset:front-cable': m(['三角肌前束'], ['三角肌中束']),
  'preset:dumbbell-front-raise': m(['三角肌前束'], ['三角肌中束']),
  'preset:machine-reverse-fly': m(['三角肌后束'], ['菱形肌', '中下斜方肌']),
  'preset:reverse-cable': m(['三角肌后束'], ['菱形肌', '中下斜方肌']),
  'preset:db-reverse': m(['三角肌后束'], ['菱形肌', '中下斜方肌']),
  'preset:face-pull': m(['三角肌后束', '中下斜方肌'], ['菱形肌', '上斜方肌']),
  // Arms
  'preset:barbell-curl': m(['肱二头肌'], ['肱肌', '前臂']),
  'preset:dumbbell-curl': m(['肱二头肌'], ['肱肌', '前臂']),
  'preset:dumbbell-incline-curl': m(['肱二头肌'], ['肱肌', '前臂']),
  'preset:machine-curl': m(['肱二头肌'], ['肱肌', '前臂']),
  'preset:cable-curl': m(['肱二头肌'], ['肱肌', '前臂']),
  'preset:hammer-curl': m(['肱肌', '肱二头肌'], ['前臂']),
  'preset:rope-curl': m(['肱肌', '肱二头肌'], ['前臂']),
  'preset:triceps-pushdown': m(['肱三头肌'], []),
  'preset:rope-extension': m(['肱三头肌'], []),
  'preset:dumbbell-extension': m(['肱三头肌'], []),
  'preset:barbell-close-grip-press': m(['肱三头肌'], ['胸大肌', '三角肌前束']),
  'preset:barbell-skull-crusher': m(['肱三头肌'], []),
  'preset:wrist': m(['前臂'], []),
  'preset:reverse-wrist': m(['前臂'], []),
  'preset:hang': m(['前臂'], ['背阔肌']),
  'preset:farmers-walk': m(['前臂'], ['上斜方肌', '竖脊肌', '腹直肌']),
  'preset:suitcase-carry': m(['前臂', '腹斜肌'], ['上斜方肌', '臀中肌']),
  // Legs & Glutes
  'preset:leg-press': m(['股四头肌', '臀大肌'], ['腘绳肌']),
  'preset:barbell-squat': m(['股四头肌', '臀大肌'], ['腘绳肌', '竖脊肌', '髋内收肌群']),
  'preset:smith-squat': m(['股四头肌', '臀大肌'], ['腘绳肌']),
  'preset:hack-squat': m(['股四头肌'], ['臀大肌']),
  'preset:goblet-squat': m(['股四头肌', '臀大肌'], ['竖脊肌']),
  'preset:dumbbell-squat': m(['股四头肌', '臀大肌'], ['竖脊肌']),
  'preset:dumbbell-bulgarian-split-squat': m(['股四头肌', '臀大肌'], ['臀中肌', '腘绳肌']),
  'preset:smith-lunge': m(['股四头肌', '臀大肌'], ['臀中肌', '腘绳肌']),
  'preset:squat': m(['股四头肌', '臀大肌'], []),
  'preset:lunge': m(['股四头肌', '臀大肌'], ['臀中肌']),
  'preset:leg-extension': m(['股四头肌'], []),
  'preset:seated-leg-curl': m(['腘绳肌'], ['小腿肌群']),
  'preset:lying-leg-curl': m(['腘绳肌'], ['小腿肌群']),
  'preset:deadlift': m(['臀大肌', '腘绳肌', '竖脊肌'], ['股四头肌', '背阔肌', '前臂', '上斜方肌']),
  'preset:sumo-deadlift': m(['臀大肌', '股四头肌', '髋内收肌群'], ['腘绳肌', '竖脊肌', '前臂']),
  'preset:dumbbell-romanian-deadlift': m(['腘绳肌', '臀大肌'], ['竖脊肌', '前臂']),
  'preset:smith-romanian-deadlift': m(['腘绳肌', '臀大肌'], ['竖脊肌']),
  'preset:barbell-romanian-deadlift': m(['腘绳肌', '臀大肌'], ['竖脊肌', '前臂']),
  'preset:barbell-hip-thrust': m(['臀大肌'], ['腘绳肌']),
  'preset:machine-hip-thrust': m(['臀大肌'], ['腘绳肌']),
  'preset:smith-hip-thrust': m(['臀大肌'], ['腘绳肌']),
  'preset:bridge': m(['臀大肌'], ['腘绳肌']),
  'preset:single-bridge': m(['臀大肌'], ['臀中肌', '腘绳肌']),
  'preset:kickback': m(['臀大肌'], ['腘绳肌']),
  'preset:hip-adduction': m(['髋内收肌群'], []),
  'preset:hip-abduction': m(['髋外展肌群', '臀中肌'], []),
  'preset:cable-abduction': m(['臀中肌', '髋外展肌群'], []),
  'preset:smith-calf': m(['小腿肌群'], []),
  'preset:machine-calf-raise': m(['小腿肌群'], []),
  'preset:seated-calf-raise': m(['小腿肌群'], []),
  // Core
  'preset:hanging-leg-raise': m(['腹直肌'], ['腹斜肌', '前臂']),
  'preset:hanging-knee-raise': m(['腹直肌'], ['腹斜肌', '前臂']),
  'preset:hanging-straight': m(['腹直肌'], ['腹斜肌', '前臂']),
  'preset:cable-crunch': m(['腹直肌'], ['腹斜肌']),
  'preset:rope-crunch': m(['腹直肌'], ['腹斜肌']),
  'preset:crunch': m(['腹直肌'], []),
  'preset:reverse-crunch': m(['腹直肌'], []),
  'preset:lying-raise': m(['腹直肌'], []),
  'preset:sit-up': m(['腹直肌'], ['腹斜肌']),
  'preset:ab-wheel': m(['腹直肌'], ['背阔肌', '竖脊肌']),
  'preset:russian-twist': m(['腹斜肌'], ['腹直肌']),
  'preset:woodchop': m(['腹斜肌'], ['腹直肌', '三角肌前束']),
  'preset:pallof': m(['腹斜肌'], ['腹直肌']),
  'preset:side-plank': m(['腹斜肌'], ['臀中肌']),
  'preset:plank': m(['腹直肌', '腹斜肌'], ['三角肌前束', '竖脊肌']),
  'preset:dead-bug': m(['腹直肌'], ['腹斜肌']),
  'preset:bird-dog': m(['竖脊肌'], ['臀大肌', '腹直肌']),
  'preset:core-training': m(['腹直肌', '腹斜肌'], ['竖脊肌']),
})

function sanitizeList(list) {
  return [...new Set((Array.isArray(list) ? list : []).filter(x => MUSCLE_SET.has(x)))]
}

export function musclesForMovement(movementId, { overrides = null, equipmentId = '', recordedName = '' } = {}) {
  const canonical = canonicalMovementId(movementId)
  const override = overrides?.[canonical] || overrides?.[movementId]
  if (override && typeof override === 'object') {
    const primary = sanitizeList(override.primary)
    const secondary = sanitizeList(override.secondary).filter(x => !primary.includes(x))
    return { primary, secondary, mapped: primary.length > 0 || secondary.length > 0, source: 'user_override' }
  }
  const preset = PRESET_MUSCLE_MAP[canonical]
  if (preset) {
    return { primary: [...preset.primary], secondary: [...preset.secondary], mapped: true, source: 'catalog' }
  }
  // These two exact historical action names describe an unambiguous muscle
  // pattern. The fallback is local to muscle analysis; never merge identities,
  // compare weights across implements, or infer a direction for mixed names.
  const named = movementId?.startsWith?.('custom:') ? ({
    '悬垂举腿': PRESET_MUSCLE_MAP['preset:hanging-leg-raise'],
    '单臂器械划船': m(['背阔肌','菱形肌'],['肱二头肌','三角肌后束']),
  })[String(recordedName).trim()] : null
  if (named) return {primary:[...named.primary],secondary:[...named.secondary],mapped:true,source:'recorded_name'}
  const item = equipmentId ? EQUIPMENT_BY_ID[equipmentId] : null
  if (item?.primaryMuscles) {
    const hits = MUSCLE_GROUPS.filter(g => g !== '其他' && item.primaryMuscles.includes(g))
    if (hits.length) return { primary: hits, secondary: [], mapped: true, source: 'equipment_hint' }
  }
  return { primary: [], secondary: [], mapped: false, source: 'unknown' }
}

/** Explicit movement → loaded joints derived from primary & secondary muscles. */
export function jointsForMovement(movementId, opts) {
  const info = musclesForMovement(movementId, opts)
  const set = new Set()
  for (const muscle of [...info.primary, ...info.secondary]) {
    for (const joint of jointsForMuscle(muscle)) set.add(joint)
  }
  return [...set]
}

export function musclesForMovements(movementIds, opts) {
  const set = new Set()
  for (const id of movementIds || []) {
    for (const group of musclesForMovement(id, opts).primary) set.add(group)
  }
  return [...set]
}

const dayOffset = (dayIso, days) => new Date(Date.parse(dayIso + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10)
const weekStart = (dayIso) => {
  const wd = new Date(Date.parse(dayIso + 'T00:00:00Z')).getUTCDay()
  return dayOffset(dayIso, -(wd === 0 ? 6 : wd - 1))
}

export function resolveMuscleRange(range, today, { startDay = '', endDay = '' } = {}) {
  const end = endDay || today
  if (range === 'today') return { start: today, end: today }
  if (range === '7d') return { start: dayOffset(today, -6), end: today }
  if (range === '14d') return { start: dayOffset(today, -13), end: today }
  if (range === '90d') return { start: dayOffset(today, -89), end: today }
  if (range === 'thisWeek') return { start: weekStart(today), end: today }
  if (range === 'lastWeek') {
    const ws = weekStart(today)
    return { start: dayOffset(ws, -7), end: dayOffset(ws, -1) }
  }
  if (range === 'thisMonth') return { start: `${today.slice(0, 7)}-01`, end: today }
  if (range === 'custom' && startDay) return { start: startDay, end }
  return { start: dayOffset(today, -27), end: today }
}

/**
 * Per-muscle stimulus summary keeping primary/secondary AND strict/unknown sets separate.
 * NEVER applies arbitrary 0.5x weighting or double-counts total training sets.
 */
export function summarizeMuscleLoad(sets, { profileId, today, overrides = null, nowMs = Date.now(), range = '28d', startDay = '', endDay = '' }) {
  const win = resolveMuscleRange(range, today, { startDay, endDay })
  const thisWeekStart = weekStart(today)
  const lastWeekStart = dayOffset(thisWeekStart, -7)
  const lastWeekEnd = dayOffset(thisWeekStart, -1)
  const cut7 = dayOffset(today, -6)
  const cut14 = dayOffset(today, -13)
  const cut28 = dayOffset(today, -27)
  const cut90 = dayOffset(today, -89)
  const prev28Start = dayOffset(today, -55)
  const prev28End = dayOffset(today, -28)

  const buckets = new Map()
  const ensure = muscle => {
    if (!buckets.has(muscle)) {
      buckets.set(muscle, {
        muscle,
        region: MUSCLE_REGION[muscle] || '其他',
        joints: jointsForMuscle(muscle),
        todayDirectSets: 0,
        todaySecondarySets: 0,
        rangeDirectStrict: 0,
        rangeDirectUnknown: 0,
        rangeSecondaryStrict: 0,
        rangeSecondaryUnknown: 0,
        direct24h: 0, direct48h: 0, direct72h: 0,
        direct7d: 0, secondary7d: 0,
        direct14d: 0, secondary14d: 0,
        direct28d: 0, secondary28d: 0,
        direct90d: 0, secondary90d: 0,
        prevDirect28d: 0,
        confirmedWork28d: 0,
        unknownType28d: 0,
        failureSets28d: 0,
        nearFailureSets28d: 0,
        thisWeekDays: new Set(),
        lastWeekDays: new Set(),
        directDays: new Set(),
        lastDirectDay: '',
        lastDirectMs: null,
        lastSecondaryMs: null,
        lastSecondaryDay: '',
        lastNearFailureMs: null,
        totalDirectSets: 0,
        totalSecondarySets: 0,
      })
    }
    return buckets.get(muscle)
  }

  let unmappedSetCount = 0
  let countedTotalSets = 0
  let confirmedWorkTotal = 0
  let unknownTypeTotal = 0
  const formatters = new Map()

  for (const set of sets || []) {
    if (set?.profileId !== profileId || !set?.day || set.day > today) continue
    if (isPendingTrainingSet(set)) continue
    if (hasUncertainLoadNote(set)) continue
    const setType = normalizeSetType(set)
    countedTotalSets += 1
    const isConfirmed = setType === 'work'
    const isUnknown = setType === 'unknown'
    if (isConfirmed) confirmedWorkTotal += 1
    else if (isUnknown) unknownTypeTotal += 1

    const info = musclesForMovement(set.movementId, { overrides, equipmentId: set.equipmentId, recordedName:set.movementName })
    if (!info.mapped) { unmappedSetCount += 1; continue }
    const timeInfo = setTimeInfo(set,formatters)
    const hasMs = timeInfo.ms !== null
    const instantMs = timeInfo.ms
    const ageHours = hasMs ? Math.max(0, (nowMs - instantMs) / 3600000) : null
    const rir = normalizeRir(set)
    const isFailure = rir.bucket === 'failure'
    const nearFailure = isFailure || rir.bucket === 'near-failure'
    const inRange = set.day >= win.start && set.day <= win.end

    for (const muscle of info.primary) {
      const b = ensure(muscle)
      b.totalDirectSets += 1
      b.directDays.add(set.day)
      if (inRange) {
        if (isConfirmed) b.rangeDirectStrict += 1
        else if (isUnknown) b.rangeDirectUnknown += 1
      }
      if (set.day === today) b.todayDirectSets += 1
      if (ageHours !== null) {
        if (ageHours <= 24) b.direct24h += 1
        if (ageHours <= 48) b.direct48h += 1
        if (ageHours <= 72) b.direct72h += 1
      }
      if (set.day >= cut7) b.direct7d += 1
      if (set.day >= cut14) b.direct14d += 1
      if (set.day >= cut28) {
        b.direct28d += 1
        if (isConfirmed) b.confirmedWork28d += 1
        else if (isUnknown) b.unknownType28d += 1
      }
      if (set.day >= cut90) b.direct90d += 1
      if (set.day >= prev28Start && set.day <= prev28End) b.prevDirect28d += 1
      if (set.day >= thisWeekStart) b.thisWeekDays.add(set.day)
      if (set.day >= lastWeekStart && set.day <= lastWeekEnd) b.lastWeekDays.add(set.day)
      if (!b.lastDirectDay || set.day > b.lastDirectDay) b.lastDirectDay = set.day
      if (hasMs && (b.lastDirectMs === null || instantMs > b.lastDirectMs)) b.lastDirectMs = instantMs
      if (isFailure && set.day >= cut28) b.failureSets28d += 1
      if (nearFailure) {
        if (set.day >= cut28) b.nearFailureSets28d += 1
        if (hasMs && (b.lastNearFailureMs === null || instantMs > b.lastNearFailureMs)) b.lastNearFailureMs = instantMs
      }
    }
    for (const muscle of info.secondary) {
      const b = ensure(muscle)
      b.totalSecondarySets += 1
      if (inRange) {
        if (isConfirmed) b.rangeSecondaryStrict += 1
        else if (isUnknown) b.rangeSecondaryUnknown += 1
      }
      if (set.day === today) b.todaySecondarySets += 1
      if (set.day >= cut7) b.secondary7d += 1
      if (set.day >= cut14) b.secondary14d += 1
      if (set.day >= cut28) b.secondary28d += 1
      if (set.day >= cut90) b.secondary90d += 1
      if (!b.lastSecondaryDay || set.day > b.lastSecondaryDay) b.lastSecondaryDay = set.day
      if (hasMs && (b.lastSecondaryMs === null || instantMs > b.lastSecondaryMs)) b.lastSecondaryMs = instantMs
    }
  }

  const consecutiveDays = (daySet) => {
    let streak = 0
    let cursor = today
    if (!daySet.has(cursor)) cursor = dayOffset(today, -1)
    while (daySet.has(cursor)) { streak += 1; cursor = dayOffset(cursor, -1) }
    return streak
  }

  const rows = [...buckets.values()].map(b => {
    const hoursSinceLast = b.lastDirectMs !== null
      ? Math.max(0, Math.round(((nowMs - b.lastDirectMs) / 3600000) * 10) / 10)
      : b.lastDirectDay
        ? Math.max(0, Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(b.lastDirectDay + 'T12:00:00Z')) / 3600000))
        : null
    const hoursSinceSecondary = b.lastSecondaryMs !== null
      ? Math.max(0, Math.round(((nowMs - b.lastSecondaryMs) / 3600000) * 10) / 10)
      : b.lastSecondaryDay
        ? Math.max(0, Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(b.lastSecondaryDay + 'T12:00:00Z')) / 3600000))
        : null
    const volumeDelta = b.direct28d - b.prevDirect28d
    const trend = b.direct28d === 0 && b.prevDirect28d === 0
      ? '无近期数据'
      : b.prevDirect28d === 0 ? '新增训练' : volumeDelta > 2 ? '增加' : volumeDelta < -2 ? '减少' : '稳定'
    return {
      muscle: b.muscle,
      region: b.region,
      joints: b.joints,
      todayDirectSets: b.todayDirectSets,
      todaySecondarySets: b.todaySecondarySets,
      rangeDirectStrict: b.rangeDirectStrict,
      rangeDirectUnknown: b.rangeDirectUnknown,
      rangeSecondaryStrict: b.rangeSecondaryStrict,
      rangeSecondaryUnknown: b.rangeSecondaryUnknown,
      direct24h: b.direct24h,
      direct48h: b.direct48h,
      direct72h: b.direct72h,
      direct7d: b.direct7d,
      secondary7d: b.secondary7d,
      direct14d: b.direct14d,
      secondary14d: b.secondary14d,
      direct28d: b.direct28d,
      secondary28d: b.secondary28d,
      direct90d: b.direct90d,
      secondary90d: b.secondary90d,
      prevDirect28d: b.prevDirect28d,
      confirmedWork28d: b.confirmedWork28d,
      unknownType28d: b.unknownType28d,
      failureSets28d: b.failureSets28d,
      nearFailureSets28d: b.nearFailureSets28d,
      thisWeekSessions: b.thisWeekDays.size,
      lastWeekSessions: b.lastWeekDays.size,
      lastDirectDay: b.lastDirectDay || null,
      hoursSinceLast,
      hoursSinceSecondary,
      hoursTimeExact: b.lastDirectMs !== null,
      consecutiveDays: consecutiveDays(b.directDays),
      totalDirectSets: b.totalDirectSets,
      totalSecondarySets: b.totalSecondarySets,
      trend,
    }
  }).sort((a, b) => b.direct28d - a.direct28d || b.totalDirectSets - a.totalDirectSets || a.muscle.localeCompare(b.muscle))

  return {
    version: MUSCLE_MAP_VERSION,
    range: win,
    countedTotalSets,
    confirmedWorkTotal,
    unknownTypeTotal,
    unmappedSetCount,
    muscles: rows,
    note: '主要肌群与辅助肌群分开统计；有效记录统一计组，不会重复累计总组数。',
  }
}
