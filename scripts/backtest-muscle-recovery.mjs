// Run with Node >= 22.15. No browser, server, export or network access.
import { readFileSync, statSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { isDeepStrictEqual } from 'node:util'

// Vite accepts plain JSON imports in the app. Supply the equivalent Node attribute.
process.env.TZ = 'UTC'
const hook = registerHooks({
  load(url, context, nextLoad) {
    return nextLoad(url, url.endsWith('.json') ? { ...context, importAttributes: { type: 'json' } } : context)
  },
})
const { analyzeMuscleRecovery, classifySetQuality, estimate1RM } = await import('../src/core/analyticsEngine.js')
const { muscleFatigue } = await import('../src/core/muscleFatigue.js')
const { setTimeInfo } = await import('../src/core/trainingSessionTiming.js')
const { validCalendarDay } = await import('../src/core/schema.js')
const { MUSCLE_GROUPS } = await import('../src/core/muscleMap.js')
hook.deregister()

const DAY = 86400000
const dateOf = ms => new Date(ms).toISOString().slice(0, 10)
const usage = '用法：node scripts/backtest-muscle-recovery.mjs [--input 本机脱敏单人记录.json]'
class CheckError extends Error {}
function check(ok, message) {
  if (!ok) throw new CheckError(message)
}

function syntheticSets() {
  const rows = []
  const moves = [['bench-press', 75], ['barbell-squat', 110], ['deadlift', 135], ['dumbbell-bench-press', 25]]
  const start = Date.UTC(2025, 0, 1, 18)
  for (let day = 0; day < 210; day++) {
    if (day % 7 === 2 || day % 7 === 5) continue
    const [move, kg] = moves[day % moves.length]
    const wave = Math.floor(day / 7) % 6
    const weight = Math.round(kg * [1, 1.1, 1.2, 1, 0.85, 0.65][wave])
    for (let n = 0; n <= [4, 5, 7, 5, 3, 2][wave]; n++) {
      const instant = start + day * DAY + n * 180000
      rows.push({
        id: String(rows.length + 1), profileId: 'synthetic', day: dateOf(instant),
        performedAt: new Date(instant).toISOString(), timeAccuracy: 'exact', timezone: 'UTC',
        setType: n ? 'work' : 'warmup', movementId: 'preset:' + move, mode: move.startsWith('dumbbell') ? 'dumbbell' : 'total',
        loadContext: 'standard-free-weight', weight: n ? weight : weight / 2, weightUnit: 'kg',
        reps: [8, 7, 6, 8, 9, 10][wave], rir: [2, 1, 0, null, 3, 4][wave],
      })
    }
  }
  return rows
}

const uniform = Object.fromEntries(MUSCLE_GROUPS.map(muscle => [muscle, 22]))
const bench = { movementId:'preset:bench-press', muscle:'胸大肌', weight:75 }
// Exercise the public calculation at the instant BEFORE each next session.
// Its own reps are withheld, including from the reference and choice of rule.
function nextVisitScenario(name, shortHours, shortReps, {changeAfter = Infinity, changedReps = 10, exercise = bench} = {}) {
  const prefix = []
  let nowMs = Date.UTC(2026, 0, 2, 14)
  const counts = () => ({ errors: 0, missedDrops: 0, falseCautions: 0, falseRed: 0, unknown: 0 })
  const totals = () => ({ visits: 0, drops: 0, previousSession: { longer: 0, shorter: 0, neutral: 0 },
    uniform22h: counts(), fixed: counts(), adaptive: counts() })
  const overall = totals()
  const afterChange = totals()
  for (let visit = 0; visit < 36; visit++) {
    const short = visit > 0 && visit % 2 === 0
    if (visit) nowMs += (short ? shortHours : 96) * 3600000
    const profileId = 'synthetic'
    const reps = short ? (visit <= changeAfter ? shortReps : changedReps) : 10
    if (visit >= 14) {
      const options = {profileId, today: dateOf(nowMs), nowMs}
      const target = item => item.muscle === exercise.muscle
      const before = analyzeMuscleRecovery(prefix, options).items.find(target)
      const control = muscleFatigue(prefix, options, {
        classifySetQuality, estimate1RM, halfLifeHours:uniform,
      }).items.find(target)
      const drop = 10 - reps >= 2
      for (const result of visit > changeAfter ? [overall, afterChange] : [overall]) {
        result.visits++
        if (drop) result.drops++
        result.previousSession[before.personalization.direction]++
        for (const [key, state] of [['uniform22h', control.baselineState], ['fixed', before.baselineState], ['adaptive', before.state]]) {
          if (state === 'unknown') { result[key].unknown++; continue }
          check(['ready', 'recovering', 'high'].includes(state), '合成对照缺少训练前判断。')
          if (drop === (state !== 'ready')) continue
          result[key].errors++
          if (state === 'high') result[key].falseRed++
          result[key][drop ? 'missedDrops' : 'falseCautions']++
        }
      }
    }
    for (let set = 0; set < 5; set++) {
      const ms = nowMs + set * 120000
      prefix.push({ id: String(prefix.length + 1), profileId, day: dateOf(ms), timezone: 'UTC',
        recordSource: 'live', performedAt: new Date(ms).toISOString(), timeAccuracy: 'estimated',
        movementId: exercise.movementId, mode: 'total', setType: 'work',
        loadContext: 'standard-free-weight', weight: exercise.weight, reps })
    }
  }
  check(['uniform22h','fixed','adaptive'].every(k=>!overall[k].unknown),'预设完整训练记录出现未知状态。')
  if (afterChange.visits) {
    check(afterChange.previousSession.neutral > 0, '表现变化后未恢复基础判断。')
    return { name, ...overall, afterChange }
  }
  if (exercise === bench) check(overall.adaptive.errors < overall.fixed.errors && overall.adaptive.missedDrops <= overall.fixed.missedDrops,
    '预设稳定对照未改善判断，或漏报增加。')
  return { name, ...overall }
}

function readInput(path) {
  let data
  try {
    if (!statSync(path).isFile()) throw new Error()
    data = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw new CheckError('无法读取本地 JSON 文件，请检查路径与格式。')
  }
  const rows = Array.isArray(data) ? data : data?.sets
  check(Array.isArray(rows) && rows.length, '请提供非空的脱敏训练组数组或包含 sets 数组的对象。')
  const profileId = rows[0]?.profileId
  check(rows.every(r => r && r.profileId === profileId), '仅支持单人数据，请先拆分不同训练人的记录。')
  check(rows.every(r => typeof r.id === 'string' && r.id && validCalendarDay(r.day)),
    '训练组需保留脱敏字符串 id 和有效的 YYYY-MM-DD 日期。')
  // The file can omit profileId throughout. Never include original identifiers in output.
  return rows.map(row => ({ ...row, profileId: 'subject' }))
}

function replay(rows, synthetic) {
  const profileId = rows[0].profileId
  const latest = new Map()
  for (const row of rows) {
    const prev = latest.get(row.id)
    if (!prev || Date.parse(row.updatedAt) > (Date.parse(prev.updatedAt) || 0)) latest.set(row.id, row)
  }
  const sets = [...latest.values()].filter(s => !s.deleted)
  const work = sets.filter(s => classifySetQuality(s) === 'confirmed_work')
  check(work.length, '缺少明确的正式组，无法回放。')
  const timestamps = work.map(s => Date.parse(s.day + 'T00:00:00Z')).sort((a,b) => a - b)
  const end = timestamps.at(-1) + DAY - 1
  const span = (end + 1 - timestamps[0]) / DAY
  check(span >= 90, '正式组记录跨度不足 90 个日历日，无法回放。')
  const instant = s => setTimeInfo(s).ms ?? Date.parse(s.day + 'T12:00:00Z')
  const ordered = sets.sort((a,b) => instant(a) - instant(b))
  const analyze = (prefix, nowMs) => analyzeMuscleRecovery(prefix, { profileId, today: dateOf(nowMs), nowMs })
  const states = { ready: 0, recovering: 0, high: 0, unknown: 0 }
  const trends = { '近期持续下降': 0, '近期连续提高': 0, '单次波动': 0, '近期较稳定': 0 }
  const intensities = { '较轻': 0, '适中': 0, '较重': 0 }
  const checks = { rest24h: 0, removeLatest: 0, duplicate: 0, otherProfile: 0 }
  let replaySets = 0, calibratedMuscleDays = 0
  for (let offset = 89; offset >= 0; offset--) {
    const now = end - offset * DAY
    const today = dateOf(now)
    const prefix = ordered.filter(s => s.day <= today && instant(s) <= now)
    const report = analyze(prefix, now)
    check(report.items.length === MUSCLE_GROUPS.length, '肌群统计不完整。')
    const last = prefix.findLast(s => classifySetQuality(s) === 'confirmed_work')
    check(last, '回放窗口缺少已完成的正式组，请核对日期及时间。')
    const rested = analyze(prefix, now + DAY)
    const removed = analyze(prefix.filter(s => s.id !== last.id), now)
    const duplicate = analyze([...prefix, { ...last }], now)
    const foreign = analyze([...prefix, { ...last, profileId: 'other', day: today,
      performedAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), reps: 2 }], now)
    check(isDeepStrictEqual(duplicate, report), '重复记录影响了统计。')
    check(isDeepStrictEqual(foreign, report), '其他训练人的记录影响了统计。')
    checks.duplicate++
    checks.otherProfile++
    replaySets += prefix.filter(s => s.day === today && classifySetQuality(s) === 'confirmed_work').length
    for (const item of report.items) {
      check(Number.isFinite(item.fatigue) && item.fatigue >= 0 && Object.hasOwn(states, item.state), '疲劳值或状态异常。')
      states[item.state]++
      if (item.lastTraining?.day === today && item.personalization.applied) calibratedMuscleDays++
      for (const [key, other] of [['rest24h', rested], ['removeLatest', removed]]) {
        const after = other.items.find(m => m.muscle === item.muscle)?.fatigue
        check(Number.isFinite(after) && after >= 0 && after <= item.fatigue,
          key === 'rest24h' ? '静息 24 小时后疲劳上升。' : '删除最新正式组后疲劳上升。')
        checks[key]++
      }
      // Count each same-day primary muscle / comparable exercise stream once.
      for (const p of item.performances) {
        if (p.day !== today || p.role !== '主要') continue
        if (Object.hasOwn(trends, p.trend)) trends[p.trend]++
        if (Object.hasOwn(intensities, p.intensity)) intensities[p.intensity]++
      }
    }
  }
  check(states.unknown < 90 * MUSCLE_GROUPS.length, '未获得可评估肌群，请核对动作映射与正式组。')
  if (synthetic) check([...Object.values(states), ...Object.values(trends), ...Object.values(intensities)].every(n => n > 0),
    '合成数据未覆盖全部状态、趋势与相对负荷。')
  return { source: synthetic ? '合成数据' : '本机输入', calendarDays: span, trainingDays: new Set(timestamps).size,
    workSets: work.length, replayDays: 90, replaySets, muscleDays: states, calibratedMuscleDays,
    primaryMuscleExerciseDays: { trends, intensities }, checks,
    note: '按 UTC 日末回放最后 90 天。仅检查模型行为与可比表现分布，未验证生理恢复或预测准确率。' }
}

try {
  const args = process.argv.slice(2)
  if (args.length === 1 && args[0] === '--help') console.log(usage)
  else {
    check(!args.length || (args.length === 2 && args[0] === '--input'), usage)
    const result = replay(args.length ? readInput(args[1]) : syntheticSets(), !args.length)
    if (!args.length) result.syntheticNextVisits = {
      note: '另设合成情形。各练36次，每次5组，不填余力。长间隔96小时做10次。第15次起先预测，再加入本次记录。比较统一22小时、分肌群和个人参数。黄或红对应首组比10次少至少2次。灰色另计。仅检验预设情形及变化后的误判，不能推断真人效果。',
      scenarios: [
        nextVisitScenario('卧推75公斤，短间隔44小时做7次', 44, 7),
        nextVisitScenario('卧推75公斤，短间隔35小时做10次', 35, 10),
        nextVisitScenario('卧推75公斤，短间隔44小时做7次，第21次训练后改为10次', 44, 7, {changeAfter:20}),
        nextVisitScenario('卧推75公斤，短间隔35小时做10次，第21次训练后改为7次', 35, 10, {changeAfter:20,changedReps:7}),
        nextVisitScenario('深蹲90公斤，短间隔44小时做10次', 44, 10,
          {exercise:{movementId:'preset:barbell-squat', muscle:'股四头肌', weight:90}}),
        nextVisitScenario('杠铃弯举25公斤，短间隔35小时做7次', 35, 7,
          {exercise:{movementId:'preset:barbell-curl', muscle:'肱二头肌', weight:25}}),
      ],
    }
    console.log(JSON.stringify(result, null, 2))
  }
} catch (error) {
  console.error(error instanceof CheckError ? error.message : '无法完成回放，请检查记录结构与字段类型。')
  process.exitCode = 1
}
