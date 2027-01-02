// An offline, forward-only comparison of readiness rules. Time, not the
// observation's position in a list, determines the pre-exercise load.
import { SESSION_GAP_MS } from './trainingSessionTiming.js'

const HOUR = 3600000
const DAY = 24 * HOUR

export const LEARNING = Object.freeze({
  lookbackDays:180, projectionDays:14, maxPairs:24, minDiscovery:6, blockSize:3,
  minGap:12, shortGap:52, longGap:72, maxGap:168, minRepDifference:2,
  maxVolumeRatio:1.25, maxLoadRatio:1.3, slower:1.20, faster:0.85,
})

const cfg = LEARNING
const validationSize = 2 * cfg.blockSize
const minPairs = cfg.minDiscovery + validationSize
const ratio = (a,b) => Math.max(a,b) / Math.min(a,b)
function median(values) {
  const s = values.slice().sort((a,b)=>a-b)
  return (s[Math.floor((s.length-1)/2)] + s[Math.floor(s.length/2)]) / 2
}

export function baseEstimate(reason, samples=0, validationDays=0) {
  return {applied:false, direction:'neutral', multiplier:1, samples, validationDays, reason}
}

function compare(block, expectedReps, candidate) {
  let errors = 0, missedDrops = 0
  for (const sample of block) {
    const drop = expectedReps - sample.reps >= cfg.minRepDifference
    if (drop !== sample.alerts[candidate]) {
      errors++
      if (drop) missedDrops++
    }
  }
  return {errors,missedDrops}
}

function better(block, expectedReps, direction) {
  const base = compare(block,expectedReps,'neutral')
  const alternative = compare(block,expectedReps,direction)
  return alternative.errors < base.errors && alternative.missedDrops <= base.missedDrops
}

// Fit on the earlier period only. Do not pick a different candidate on
// validation data. Each later block must improve without more false greens.
function validate(history) {
  if (history.length < minPairs) return baseEstimate('需要更多次相近训练，暂按基础模型估计。',history.length)
  // Split first. Later workloads cannot select training examples or move
  // the holdout boundary. A mismatched validation block vetoes calibration.
  const discovery = history.slice(0,-validationSize)
  const dose = median(discovery.map(s=>s.dose))
  const count = median(discovery.map(s=>s.count))
  const matches = s => ratio(s.dose,dose)<=cfg.maxLoadRatio && ratio(s.count,count)<=cfg.maxVolumeRatio
  const training = discovery.filter(matches)
  const validation = history.slice(-validationSize)
  const n = training.length + validation.filter(matches).length
  if (training.length < cfg.minDiscovery || !validation.every(matches)) {
    return baseEstimate('前次训练量差异较大，暂不调整。',n)
  }
  const short = training.filter(s=>s.gap <= cfg.shortGap)
  const long = training.filter(s=>s.gap >= cfg.longGap)
  const blocks = [history.slice(-validationSize,-cfg.blockSize), history.slice(-cfg.blockSize)]
  if (short.length < 3 || long.length < 3 ||
      blocks.some(block=> !block.some(s=>s.gap <= cfg.shortGap) || !block.some(s=>s.gap >= cfg.longGap))) {
    return baseEstimate('长短间隔的对照不足，暂不调整。',n)
  }
  const reps = long.map(s=>s.reps).sort((a,b)=>a-b)
  const reference = median(reps)
  if (reps.at(-1) - reps[0] > 2) return baseEstimate('间隔较长时的表现也有波动，暂不调整。',n)
  const dips = short.filter(s=>reference-s.reps >= cfg.minRepDifference).length
  const direction = dips >= short.length * 2/3 ? 'longer' : dips === 0 ? 'shorter' : null
  if (!direction || !better(training,reference,direction)) {
    return baseEstimate('不同间隔下的表现未显示调整会更可靠。',n)
  }
  const baselineErrors = compare(validation,reference,'neutral').errors
  const validationErrors = compare(validation,reference,direction).errors
  if (!blocks.every(block=>better(block,reference,direction))) {
    return {...baseEstimate('调整在两段后续训练中未能持续改善判断。',n,validationSize),
      baselineErrors,validationErrors}
  }
  const shortHours = Math.round(median(short.map(s=>s.gap)))
  const longHours = Math.round(median(long.map(s=>s.gap)))
  return {applied:true, direction, samples:n, validationDays:validationSize,
    multiplier:direction==='longer' ? cfg.slower : cfg.faster, baselineErrors,validationErrors,
    reason:`对比以往约${shortHours}和${longHours}小时两种间隔，` + (direction==='longer'
      ? '较短间隔后常少做几次，建议多留恢复时间。' : '较短间隔后表现也稳定，可稍早热身评估。')}
}

// Compare the first local work set, avoiding cherry-picking the best of a
// longer session. Never use secondary participation to learn a muscle's speed.
function keyFor(row) {
  const {signal} = row
  if (!row.primary || !row.timed || !signal.usable || row.hint) return null
  return JSON.stringify([signal.stream,signal.kg,signal.reserve,row.order])
}

function recommendation(first, samples) {
  if (!first.primary) return baseEstimate('辅助参与计入负荷，个人间隔只参考主练表现。')
  if (first.signal.lighter) return baseEstimate('可能主动减量，当前负荷不用于调整恢复速度。')
  if (!first.key) return baseEstimate('缺少可靠的训练时间、重量或器械对照。')
  // Only completed earlier days may influence this session, even when an
  // imported or incomplete row is recorded later on the same calendar day.
  const history = samples.filter(s=>s.key === first.key && s.endDay < first.day &&
    s.end < first.at && first.at-s.at <= cfg.lookbackDays*DAY)
  if (!history.length) return baseEstimate('还没有相同重量与动作条件的间隔对照。')
  return validate(history.slice(-cfg.maxPairs))
}

function project(recent, first, halfLife, caution) {
  const alerts = {}
  for (const [direction,scale] of [['neutral',1],['longer',cfg.slower],['shorter',cfg.faster]]) {
    let remaining=0
    for (const row of recent) {
      if (row.at >= first.at) continue
      const multiplier = first.key === row.key ? scale : 1
      remaining += row.stimulus * 2 ** (-(first.at - row.at) / HOUR / (halfLife * multiplier))
    }
    alerts[direction] = remaining >= caution
  }
  return alerts
}

// rows are private to this calculation. Only aggregated evidence is returned.
// A completed observation can influence the NEXT session, never its own decay.
export function localTimeline(rows, invalidDays, {halfLife,caution,nowMs,cut90}) {
  // A manual session can be discontiguous. Never pull a later exercise
  // forward across intervening sessions, even if it has the same override.
  const groups = []
  for (const row of rows) {
    row.key=keyFor(row)
    const prior=groups.at(-1)?.at(-1)
    if (!prior || prior.session!==row.session || row.at-prior.at > SESSION_GAP_MS) groups.push([])
    groups.at(-1).push(row)
  }
  const samples=[]
  let previous=null, recent=[], fatigue=0, baselineFatigue=0, lastSession=null, lastTraining=null
  const contributions=[]
  let personalization=baseEstimate('暂无近期训练记录。')
  for (const group of groups) {
    const first=group[0], last=group.at(-1)
    const direct=group.filter(row=>row.primary).length
    const decision=group.some(row=>row.day>=cut90) ? recommendation(first,samples) : null
    for (const row of group) {
      if (row.day < cut90 || !decision) continue
      const result = row.key === first.key ? decision : baseEstimate('当前动作或重量与首组不同，采用基础估计。')
      const hours = Math.max(0,(nowMs-row.at)/HOUR)
      const base = row.stimulus * 2 ** (-hours/halfLife)
      baselineFatigue += base
      const decayHours=halfLife*(result.applied?result.multiplier:1)
      fatigue += row.stimulus * 2 ** (-hours/decayHours)
      contributions.push({stimulus:row.stimulus,decayHours,earliest:row.earliest ?? row.at,latest:row.latest ?? row.at})
      if (!lastTraining || row.at >= lastTraining.at) {
        lastTraining={day:row.day,at:row.at,hours:Math.round(hours*100)/100,accuracy:row.accuracy,
          role:row.primary?'主要':'辅助',calibration:result.multiplier}
        lastSession={day:first.day,direct,secondary:group.length-direct}
        personalization=result
      }
    }

    const clean = first.key && direct>=2 && group.every(row=>row.timed && !row.signal.lighter &&
      !row.hint && !invalidDays.has(row.day)) && last.at-first.at <= SESSION_GAP_MS
    const gap = previous ? (first.at-previous.end)/HOUR : 0
    const dose = group.reduce((sum,row)=>sum+row.stimulus,0)
    recent=recent.filter(row=>row.at >= first.at-cfg.projectionDays*DAY)
    if (clean && previous?.clean && first.key===previous.key && gap>=cfg.minGap && gap<=cfg.maxGap &&
        previous.day < first.day && ratio(previous.count,group.length)<=cfg.maxVolumeRatio &&
        ![...invalidDays].some(day=>day>=previous.day && day<=first.day)) {
      samples.push({key:first.key,at:first.at,end:last.at,endDay:last.day,gap,reps:first.reps,dose:previous.dose,count:previous.count,
        alerts:project(recent,first,halfLife,caution)})
    }
    for (const row of group) recent.push(row)
    previous={key:first.key,day:last.day,end:last.at,dose,clean,count:group.length}
  }
  if (lastTraining) delete lastTraining.at
  const value=(at,edge)=>contributions.reduce((sum,row)=>sum+row.stimulus*2**(-Math.max(0,at-row[edge])/HOUR/row.decayHours),0)
  const crossing=edge=>{
    if (value(nowMs,edge)<caution) return nowMs
    let lo=nowMs,hi=nowMs+cfg.projectionDays*DAY
    if (value(hi,edge)>=caution) return null
    while(hi-lo>60000) {
      const mid=(lo+hi)/2
      if (value(mid,edge)>=caution) lo=mid
      else hi=mid
    }
    return hi
  }
  const forecast={lower:value(nowMs,'earliest'),upper:value(nowMs,'latest'),
    earliestMs:crossing('earliest'),latestMs:crossing('latest')}
  return {fatigue,baselineFatigue,lastSession,lastTraining,personalization,forecast}
}
