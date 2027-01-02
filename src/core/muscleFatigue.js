// Product heuristics, not measured physiology. Each event uses only prior days.
// Rest or deleting the latest set cannot increase the remaining contributions.
import { MUSCLE_GROUPS, musclesForMovement, summarizeMuscleLoad } from './muscleMap.js'
import { comparableLoad, equipmentContextKey, hasUncertainLoadNote } from './loadContext.js'
import { standardizeSetLoad } from './loadStandardization.js'
import { canonicalMovementId, isDistance, isTimed, movementName } from './movements.js'
import { calendarDayOfInstant, mentionsDeload, normalizeRir, normalizeWeightUnit } from './trainingMetricsMeta.js'
import { parsedStamp } from './syncVersion.js'
import { groupTrainingSessions, setTimeInfo, recoveryTimeBounds } from './trainingSessionTiming.js'
import { validCalendarDay } from './schema.js'
import { LEARNING, localTimeline } from './recoveryLearning.js'
import { addDays } from './date.js'
import { growthKey } from './growth.js'

export const FATIGUE_MODEL = Object.freeze({
  version: 'local-fatigue-v4',
  primary: 1, secondary: 0.5, minWork: 2, caution: 1.65, high: 5.5,
  rirFactors: Object.freeze([1.35, 1.16, 1, 0.86, 0.72]),
  minReferenceDays: 3, minReserveDays: 4, historyDays: 90, maxSamples: 8,
  compoundFactor: 1.05, relativeAnchor: 0.72, relativeSlope: 1.35,
  learning: LEARNING, lightLoadRatio:0.85,
  halfLifeHours: Object.freeze({
    胸大肌: 22, 背阔肌: 22, 中下斜方肌: 19, 上斜方肌: 19, 菱形肌: 19,
    三角肌前束: 17, 三角肌中束: 17, 三角肌后束: 17, 肱二头肌: 16, 肱三头肌: 17,
    肱肌: 16, 前臂: 15, 股四头肌: 26, 腘绳肌: 26, 臀大肌: 24, 臀中肌: 20,
    髋内收肌群: 20, 髋外展肌群: 20, 小腿肌群: 18, 腹直肌: 16, 腹斜肌: 16, 竖脊肌: 24, 其他: 20,
  }),
})
const model = FATIGUE_MODEL
const round = n => Math.round(n * 100) / 100
const clip = (n, lo, hi) => Math.max(lo, Math.min(hi, n))
function median(values) {
  const sorted = [...values].sort((a,b) => a-b)
  const i = Math.floor(sorted.length / 2)
  return (sorted[i] + sorted[sorted.length - 1 - i]) / 2
}

// Never infer an equipment identity or convert assistance to lifted weight.
// A repeated strength test must keep the station, base, side and unit conventions.
function comparableEvent(set, rir, estimate1RM) {
  if (!comparableLoad(set) || set.mode === 'body' || set.mode === 'assisted' ||
      isTimed(set.movementId) || isDistance(set.movementId) ||
      (set.weightUnit && !normalizeWeightUnit(set.weightUnit))) return null
  const snap = set.loadSnapshot
  // SetSheet's perSide switch describes reps. For plates a verified frozen
  // weight convention is required rather than guessing from that switch.
  if (set.mode === 'plates' && typeof snap?.isPerSide !== 'boolean') return null
  if (snap?.weightUnit && snap.weightUnit !== (set.weightUnit || 'kg')) return null
  const load = standardizeSetLoad(set.mode === 'plates' ? {...set, perSide:snap.isPerSide} : set)
  if (!load.verified || load.isAssisted || snap?.isAssisted || !(load.standardizedKg > 0)) return null
  const key = JSON.stringify([canonicalMovementId(set.movementId), set.gymId || '', equipmentContextKey(set),
    set.mode, !!set.perSide, load.rawUnit, load.equipmentCategory, load.baseWeightKg, snap?.manufacturer,
    snap?.model, snap?.isPerSide, snap?.loadContextVersion, snap?.barWeightKg, snap?.startingResistanceKg])
  const kg = load.standardizedKg
  // Compare actual completed reps, even on days when the optional RIR was
  // recorded. Stopping RIR entry alone must never look like declining strength.
  const score = rir.rirCapped ? null : estimate1RM(kg, set.reps).epley
  const capacityKg = score === null ? null : estimate1RM(kg, set.reps, rir).epley
  return { key, kg, score, capacityKg }
}

// Compare one best observation per day to prevent a long workout becoming its own baseline.
function assess(set, history, estimate1RM) {
  const rir = normalizeRir(set)
  const event = comparableEvent(set, rir, estimate1RM)
  let effort = rir.rir === null ? 1 : model.rirFactors[rir.rir]
  let inferred = false, loadFactor = 1
  let lighter = mentionsDeload(set) || rir.rirCapped || rir.rir >= 4
  let performance = '缺少同条件对照', relativeLoad = null
  if (event) {
    const { key, kg, score, capacityKg } = event
    const series = history.get(key) || {days:[], weights:[]}
    const {days,weights} = series
    const minDay = addDays(set.day, -model.historyDays)
    const prior = days.filter(d => d.day < set.day && d.day >= minDay).slice(-model.maxSamples)
    const scores = prior.map(d => d.best)
    if (scores.length >= model.minReferenceDays) {
      relativeLoad = kg / median(prior.map(d => d.capacityKg))
      loadFactor = clip(1 + (relativeLoad - model.relativeAnchor) * model.relativeSlope, 0.65, 1.2)
    }
    // A large reduction in the working weight can be intentional. Keep the
    // set in local workload but do not teach the learner that strength fell.
    const references = weights.filter(d => d.day < set.day && d.day >= minDay).slice(-model.maxSamples)
    if (!lighter && score !== null) {
      // Keep a separate *observed* weight history for this screen. Otherwise
      // a one-time change of programme could be rejected as light forever.
      // Explicit deloads never enter either history.
      if (weights.at(-1)?.day !== set.day) weights.push({day:set.day,kg})
      if (weights.length > model.maxSamples + 1) weights.shift()
      weights.at(-1).kg = Math.max(weights.at(-1).kg,kg)
      history.set(key,series)
      if (references.length >= model.minReferenceDays &&
          kg < median(references.map(d=>d.kg)) * model.lightLoadRatio) lighter = true
    }
    if (!lighter && rir.rir === null && set.reps <= 12) {
      const capacity = prior.map(d => d.capacity.get(kg)).filter(Number.isFinite)
      // Estimate only within a tight band at the exact load. Never infer failure.
      if (capacity.length >= model.minReserveDays && Math.max(...capacity) - Math.min(...capacity) <= 2) {
        const reserve = median(capacity) - set.reps
        if (reserve >= 1 && reserve <= 3) {
          effort = (1 + model.rirFactors[Math.round(reserve)]) / 2
          inferred = true
        }
      }
    }
    if (score !== null && !lighter) {
      let current = days.at(-1)
      if (current?.day !== set.day) {
        current = {day:set.day, best:score, capacityKg, capacity:new Map()}
        days.push(current)
        if (days.length > model.maxSamples + 1) days.shift()
      }
      current.best = Math.max(current.best,score)
      current.capacityKg = Math.max(current.capacityKg,capacityKg)
      if (rir.rir !== null) current.capacity.set(kg,Math.max(current.capacity.get(kg) || 0, set.reps + rir.rir))
      if (scores.length >= 2) {
        const [a,b] = scores.slice(-2)
        performance = current.best < b && b < a ? '近期持续下降'
          : current.best > b && b > a ? '近期连续提高'
          : current.best < b * 0.98 ? '单次波动' : '近期较稳定'
      }
    }
  }
  if (lighter) performance = '可能减量，暂不比较'
  // Isometric duration is not repetitions. A 30-second hold is the anchor;
  // the bounded square-root heuristic avoids treating a very long hold as
  // unlimited fatigue. Distance remains separate and uncalibrated.
  const repsFactor = isTimed(set.movementId) ? clip(Math.sqrt(set.reps / 30), 0.35, 2)
    : isDistance(set.movementId) ? 1 : clip(1 + (set.reps - 8) * 0.016, 0.9, 1.12)
  return { stimulus: effort * repsFactor * loadFactor, inferred, missing: rir.rir === null,
    nearFailure: rir.rir === 0 || rir.rir === 1, performance, relativeLoad, lighter,
    usable:event?.score != null && !lighter, kg:event?.kg, reserve:rir.rir,
    stream: event?.key || growthKey(set) }
}

function uniqueSets(sets, profileId, today, start) {
  const rows = new Map()
  if (!profileId) return []
  for (const set of sets || []) {
    if (set?.profileId !== profileId || !set.id) continue
    const old = rows.get(set.id)
    if (!old) { rows.set(set.id, set); continue }
    const a = parsedStamp(set.updatedAt), b = parsedStamp(old.updatedAt)
    const order = a && b ? a.seconds - b.seconds || a.micros - b.micros : Number(!!a) - Number(!!b)
    if (order > 0 || (!order && set.deleted)) rows.set(set.id,set)
  }
  return [...rows.values()].filter(s => !s.deleted && validCalendarDay(s.day) && s.day >= start && s.day <= today)
    .sort((a,b) => a.day.localeCompare(b.day) || (Date.parse(a.performedAt) || 0) - (Date.parse(b.performedAt) || 0)
      || String(a.id).localeCompare(String(b.id)))
}

function emptyMuscle(muscle) {
  return { muscle, fatigue:0, stimulus7d:0, stimulus28d:0, stimulus90d:0,
    unknownType28d:0, warmup28d:0, unresolved7d:0, observed90d:0, observed28d:0, observedDirect7d:0, observedSecondary7d:0, observedLastSession:null, estimatedTimeSets:0, dateOnlySets:0, inferredRirSets:0, missingRirSets:0,
    nearFailure7d:0, uncertainMapping:false, events:[], invalidDays:new Set(), performances:new Map(),
    previous:{7:0,28:0,90:0}, lastDirect:null, lastSecondary:null }
}

export function muscleFatigue(sets, {
  profileId, today, overrides, nowMs, sessionOverrides, excludedDays=[], excludedLocalDays, includeRecordDetails=false,
}, {classifySetQuality, estimate1RM, halfLifeHours=model.halfLifeHours}) {
  const muscles = new Map(MUSCLE_GROUPS.map(name => [name,emptyMuscle(name)]))
  const history = new Map(), work = [], formatters = new Map(), timezones = new Map()
  const contextSets = [], sessionById = new Map(), uncertainDays = new Set(excludedDays)
  const cut7 = addDays(today,-6), cut28 = addDays(today,-27), cut90 = addDays(today,-89)
  const prev7 = addDays(cut7,-7), prev28 = addDays(cut28,-28), prev90 = addDays(cut90,-90)
  // The oldest scored set needs its own 180-day learning history, the
  // preceding projection and strength references. This is independent of now.
  const contextStart = addDays(cut90,-LEARNING.lookbackDays-LEARNING.projectionDays-2)
  const start = addDays(contextStart,-2*model.historyDays)
  let unmappedSets = 0, unknownSets = 0, incompleteSets = 0, warmupSets = 0
  let recorded7d=0,recorded28d=0,estimated7d=0,estimated28d=0
  const excludedRecords=[]
  const exclude=(set,reason,targets=[])=>{
    if (includeRecordDetails && set.day >= cut28) excludedRecords.push({id:set.id,reason,targets:[...targets]})
  }
  for (const original of uniqueSets(sets,profileId,today,start)) {
    // A date edit can retain the old performedAt. Respect the edited day and
    // discard the stale instant in this analysis only, including 24/48/72h counts.
    const set = original.performedAt && calendarDayOfInstant(original.performedAt, original.timezone, formatters) !== original.day
      ? {...original, performedAt:null, recordSource:'backfill'} : original
    const quality = classifySetQuality(set)
    const time = setTimeInfo(set,formatters)
    if (time.ms !== null && time.ms > nowMs) continue
    if (quality !== 'incomplete') {
      if (set.day >= cut7) recorded7d++
      if (set.day >= cut28) recorded28d++
    }
    if (typeof set.movementId !== 'string' || !set.movementId.trim()) {
      if (set.day >= cut28) incompleteSets++
      exclude(set,'动作缺失')
      uncertainDays.add(set.day)
      continue
    }
    const info = musclesForMovement(set.movementId,{overrides,equipmentId:set.equipmentId,recordedName:set.movementName})
    if (!info.mapped) {
      uncertainDays.add(set.day)
      if (set.day >= cut28) unmappedSets++
      exclude(set,'未关联肌群')
      continue
    }
    const targets = new Set([...info.primary,...info.secondary])
    // Display the actual valid recorded groups independently of whether the
    // weight/time can support a reliable recovery estimate. Warmups remain
    // visible as recorded groups, but are not treated as work.
    if (quality !== 'incomplete' && set.day >= cut90) {
      for (const name of targets) {
        const m=muscles.get(name), primary=info.primary.includes(name)
        m.observed90d++
        if (set.day >= cut28) m.observed28d++
        if (set.day >= cut7) m[primary?'observedDirect7d':'observedSecondary7d']++
        if (!m.observedLastSession || m.observedLastSession.day < set.day)
          m.observedLastSession={day:set.day,direct:0,secondary:0}
        if (m.observedLastSession.day === set.day) m.observedLastSession[primary?'direct':'secondary']++
      }
    }
    const valid = quality !== 'incomplete' && quality !== 'excluded' && !hasUncertainLoadNote(set)
    if (!valid || (['total','dumbbell'].includes(set.mode) && set.weight === 0)) {
      for (const name of targets) muscles.get(name).invalidDays.add(set.day)
      if (set.day >= cut28) {
        incompleteSets++
        for (const name of targets) {
          if (set.day >= cut7) muscles.get(name).unresolved7d++
        }
      }
      exclude(set,'缺项或待确认',targets)
      continue
    }
    if (quality === 'confirmed_warmup') {
      if (set.day >= cut28) {
        warmupSets++
        for (const name of targets) muscles.get(name).warmup28d++
      }
      exclude(set,'热身组',targets)
      continue
    }
    if (set.day >= cut7) estimated7d++
    if (set.day >= cut28) estimated28d++
    if (quality === 'unknown_type' && set.day >= cut28) {
      unknownSets++
      for (const name of targets) muscles.get(name).unknownType28d++
    }
    const signal = assess(set, history, estimate1RM)
    if (set.day < contextStart) continue
    contextSets.push(set)
    if (set.day >= cut90) work.push(set)
    // Calendar-only entries have ~12 h uncertainty. Noon is an integration
    // anchor, never presented as a recorded clock time.
    const bounds = recoveryTimeBounds(set,time,nowMs,timezones,formatters)
    const instant = time.ms ?? (bounds.earliest+bounds.latest)/2
    const hours = Math.max(0,(nowMs - instant) / 3600000)
    const compound = info.primary.length > 1 || info.secondary.length >= 2
    for (const name of targets) {
      const m = muscles.get(name)
      const primary = info.primary.includes(name)
      const stimulus = signal.stimulus * (primary ? model.primary : model.secondary) * (compound ? model.compoundFactor : 1)
      if (time.ms === null) m.invalidDays.add(set.day)
      m.events.push({id:set.id,day:set.day,at:instant,...bounds,timed:time.source==='performedAt' && (time.accuracy==='exact'|| (time.accuracy==='estimated' && ['live','buddy'].includes(set.recordSource))) && set.recordSource!=='backfill',
        accuracy:time.accuracy,primary,stimulus,signal,reps:set.reps,hint:info.source==='equipment_hint'||info.source==='recorded_name'})
      if (set.day < cut90) {
        if (set.day >= prev90) m.previous[90] += stimulus
        continue
      }
      if (set.day < cut28 && set.day >= prev28) m.previous[28] += stimulus
      if (set.day < cut7 && set.day >= prev7) m.previous[7] += stimulus
      m.stimulus90d += stimulus
      if (set.day >= cut28) {
        m.stimulus28d += stimulus
        if (signal.inferred) m.inferredRirSets++
        if (signal.missing) m.missingRirSets++
        if (time.ms === null) m.dateOnlySets++
        else if (time.accuracy !== 'exact') m.estimatedTimeSets++
        if ((info.source === 'equipment_hint' || info.source === 'recorded_name')) m.uncertainMapping = true
      }
      if (set.day >= cut7) {
        m.stimulus7d += stimulus
        if (signal.nearFailure) m.nearFailure7d++
      }
      const last = {hours:round(hours), accuracy:time.accuracy}
      const field = primary ? 'lastDirect' : 'lastSecondary'
      if (!m[field] || last.hours <= m[field].hours) m[field] = last
      m.performances.set(signal.stream,{name:set.movementName || movementName(set.movementId),
        day:set.day, trend:signal.performance, role:primary?'主要':'辅助',
        ...(includeRecordDetails ? {setId:set.id} : {}),
        intensity:signal.relativeLoad === null ? null : signal.relativeLoad >= 0.8 ? '较重' : signal.relativeLoad < 0.6 ? '较轻' : '适中'})
    }
  }
  for (const session of groupTrainingSessions(contextSets,{profileId,sessionOverrides})) {
    const moves = new Set()
    for (const interval of session.intervals) {
      moves.add(interval.movementId)
      sessionById.set(interval.setId,{session,order:moves.size})
    }
  }
  const summary = summarizeMuscleLoad(work,{profileId,today,overrides,nowMs})
  const counts = new Map(summary.muscles.map(row=>[row.muscle,row]))
  const items = [...muscles.values()].map(m => {
    const {events,invalidDays,previous,lastDirect,lastSecondary,...metrics}=m
    for (const event of events) Object.assign(event,sessionById.get(event.id))
    events.sort((a,b)=>a.at-b.at || String(a.id).localeCompare(String(b.id)))
    for (const day of excludedLocalDays?.get(m.muscle) || []) invalidDays.add(day)
    const {baselineFatigue,...timeline} = localTimeline(events,new Set([...uncertainDays,...invalidDays]),{
      halfLife:halfLifeHours[m.muscle],caution:model.caution,nowMs,cut90})
    const {fatigue,lastTraining}=timeline
    const load = counts.get(m.muscle)
    const n = (load?.direct90d || 0) + (load?.secondary90d || 0)
    const performances = [...m.performances.values()].sort((a,b)=>b.day.localeCompare(a.day))
    const gaps = []
    if (n < model.minWork) gaps.push('近90天有效训练不足2组')
    if ((load?.direct28d || 0) < 2) gaps.push('近28天主练记录不足2组')
    if (m.warmup28d) gaps.push(`近28天${m.warmup28d}组热身未计入估算`)
    if (m.unknownType28d) gaps.push(`近28天${m.unknownType28d}组旧记录组别未标，按一般训练估算`)
    if (m.unresolved7d) gaps.push('近7天存在无法判断刺激的记录，训练量可能偏低')
    if (m.dateOnlySets || lastTraining?.accuracy === 'unknown') gaps.push('仅有日期的记录按当天时段保守估算')
    if (m.estimatedTimeSets || lastTraining?.accuracy === 'estimated') gaps.push('部分训练时间为估算，试练时间按较晚边界判断')
    if (m.uncertainMapping) gaps.push('部分肌群按动作名称或器械提示估计')
    if (m.missingRirSets) gaps.push(`近28天有${m.missingRirSets}组未填余力，` + (m.inferredRirSets
      ? `其中${m.inferredRirSets}组参考同重量历史，均未假设力竭` : '按一般强度估算，未假设力竭'))
    if (n && !performances.some(p => p.intensity)) gaps.push('同条件负荷样本不足，未推断相对重量')
    const confidence = n < 3 || (load?.direct28d || 0) < 2 || m.dateOnlySets || m.unresolved7d || m.uncertainMapping || lastTraining?.accuracy === 'unknown'
      ? 'low' : gaps.length || n < 8 ? 'medium' : 'high'
    // Low-quality / stale auxiliary evidence cannot produce a positive green.
    // Date uncertainty is handled by the conservative upper load boundary.
    const trialSupported=n>=3 && (load?.direct28d||0)>=2 && !m.unresolved7d && !m.uncertainMapping
    const readiness = value => n < model.minWork ? 'unknown' : value >= model.high ? 'high'
      : value >= model.caution ? 'recovering' : trialSupported ? 'ready' : 'unknown'
    const trends = {}
    for (const days of [7,28,90]) {
      const current = m['stimulus'+days+'d'], prior = previous[days]
      trends[days] = !prior || !current ? '缺对照'
        : current > prior * 1.1 ? '上升' : current < prior * 0.9 ? '下降' : '持平'
    }
    return {...load, ...metrics, ...timeline, performances, confidence, trialSupported, state:readiness(timeline.forecast.upper),
      baselineState:readiness(baselineFatigue), dataGaps:gaps, trends,
      hoursSinceLast:lastDirect?.hours ?? null, hoursSinceSecondary:lastSecondary?.hours ?? null,
      hoursTimeExact:lastDirect?.accuracy === 'exact',
      fatigue:round(fatigue), stimulus7d:round(m.stimulus7d), stimulus28d:round(m.stimulus28d),
      stimulus90d:round(m.stimulus90d), halfLifeHours:halfLifeHours[m.muscle]}
  })
  return {items,unmappedSets,unknownSets,incompleteSets,warmupSets,recorded7d,recorded28d,estimated7d,estimated28d,...(includeRecordDetails?{excludedRecords}:{}),modelVersion:model.version}
}
