import { planTitle, shortName } from '../core/trainingTitle.js'
// AI 计划模板导出与粘贴导入的纯逻辑：不动数据库结构，只复用 schema-1 的 plans（planScheme）与 movements（custom:*）。
import { DAY_NAMES } from './date.js'
import { canonicalMovementId, movementOptions } from './movements.js'
import { movementAliases } from './movementAliases.js'
import { equipmentSupports } from './equipment.js'
import { enabledArchiveIds, isMovementVariant, visibleMovementChoice } from './movementPresentation.js'
import { dayOfWeek, targetSets, uniqueDayMoves } from './plans.js'
import { makeMovement, makeScheme, withMovement } from './schema.js'

const NAMES = ['一', '二', '三', '四', '五', '六', '日']

const stripParen = (text) => String(text ?? '').replace(/（[^）]*）|\([^)]*\)/g, '')
/** 匹配用的归一化：去掉空格与括号补充说明，大小写不敏感。 */
const keyOf = (text) => stripParen(text).replace(/\s+/g, '').toLowerCase()

/** 「周一 / 星期三 / 3」都认；认不出来返回 0。 */
export function weekdayOf(key) {
  const text = String(key ?? '').trim()
  if (/^[1-7]$/.test(text)) return Number(text)
  const hit = NAMES.findIndex((name) => text.includes(name))
  return hit >= 0 ? hit + 1 : 0
}

/** 从 AI 回复里抠出 JSON：剥掉前后的寒暄与 ```json 代码块。 */
export function extractJson(text) {
  const source = String(text ?? '')
  const fenced = source.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = fenced ? fenced[1] : source
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(body.slice(start, end + 1))
  } catch {
    return null
  }
}

/**
 * AI 给的动作名对到库里已有的动作：精确 → 去空格去括号后的宽松 / 包含匹配 → 都没有就返回 null（由调用方新建自定义动作）。
 * 命中的都是库里现成的 id，历史重量曲线与 📍 定位不会断。
 */
export function matchMovement(name, options = []) {
  const text = String(name ?? '').trim()
  if (!text) return null
  const exact = options.find((option) => option.name === text)
  if (exact) return exact
  const want = keyOf(text)
  if (want.length < 2) return null
  const matches = options.filter(option => [option.name, ...movementAliases(option.id)].some(alias => keyOf(alias) === want))
  // 不猜测含糊的简称（例如“弯举”）；精确别名优先于模糊包含。
  return matches.length === 1 ? matches[0] : null
}

/** 目标文本规范化：复用 targetSets 解析，组数收口到 1–99（超出的按 99 记）；没写组数就按 3 组补上。 */
export function normalizeTarget(target, explicit) {
  const text = String(target ?? '').trim()
  const parsed = targetSets({ target: text })
  const leading = text.match(/^(\d+)\s*组/)
  // targetSets 对越界组数直接返回 null；这里按 1–99 收口，而不是当成「没写组数」
  const sets = (Number.isInteger(explicit) && explicit > 0 && explicit <= 99 ? explicit : null) ?? parsed ?? (leading ? Math.min(99, Math.max(1, Number(leading[1]))) : 3)
  const next = leading ? text.replace(/^\d+\s*组/, `${sets} 组`) : text ? `${sets} 组 × ${text}` : `${sets} 组`
  return { target: next, targetSets: sets }
}

const moveOf = (move) => ({ name: move.name, ...normalizeTarget(move.target, targetSets(move)), ...(move.pointId ? { pointId: move.pointId } : {}), ...(move.altId ? { altId: move.altId, altName: move.altName } : {}), ...(move.group ? { group: move.group } : {}) })

const daySample = (scheme, weekday) => {
  const day = dayOfWeek(scheme, weekday)
  return { title: planTitle(day), ...(shortName(day.manualTitle) ? { manualTitle: shortName(day.manualTitle) } : {}), isFreeDay: Boolean(day.isFreeDay), ...(day.note ? { note: day.note } : {}), moves: (day.moves || []).map(moveOf) }
}

const weekSample = (scheme) => {
  const days = {}
  for (let weekday = 1; weekday <= 7; weekday += 1) days[weekday] = daySample(scheme, weekday)
  return { name: scheme?.name || 'AI 周计划', days }
}

/** 复制给 AI 的模板：只要求输出一段 JSON，附当前方案作参考与全部可用动作清单。 */
export function buildPlanPrompt({ document, mode = 'week', weekday = 1, scheme }) {
  const enabled = enabledArchiveIds(document, scheme?.profileId)
  const used = new Set((document?.sets || []).filter(set => set.profileId === scheme?.profileId).map(set => canonicalMovementId(set.movementId)))
  for (const day of Object.values(scheme?.days || {})) for (const move of day?.moves || []) used.add(canonicalMovementId(move.id))
  const names = movementOptions(document?.movements || [])
    .filter(option => visibleMovementChoice({ value: option.id, label: option.name }, '', enabled) && (!isMovementVariant(option.id) || used.has(option.id)))
    .map(option => option.name)
  const sample = mode === 'week' ? weekSample(scheme) : daySample(scheme, weekday)
  return [
    '你是我的健身教练，请按下面的要求给我一份训练计划。',
    '要求：只输出一段 JSON，不要任何解释文字；动作优先从文末清单里选，休息日设 "isFreeDay": true；每个动作写 name 和 target（target 写成「3 组 × 10–12 次」）；如保留原动作，可保留原有 targetSets、pointId、altId、altName、group。',
    `参考（我当前${mode === 'week' ? '在用的周计划' : `${DAY_NAMES[weekday]}的计划`}）：`,
    JSON.stringify(sample),
    '可用动作清单：',
    names.join('、'),
  ].join('\n')
}

const normalizeDay = (raw, weekday, options, newMoves, counter) => {
  const isFreeDay = Boolean(raw?.isFreeDay)
  const title = String(raw?.title ?? '').trim() || DAY_NAMES[weekday]
  const list = Array.isArray(raw?.moves) ? raw.moves : []
  const moves = list
    .map((entry) => {
      const name = typeof entry === 'string' ? entry.trim() : String(entry?.name ?? '').trim()
      if (!name) return null
      const { target, targetSets: sets } = normalizeTarget(typeof entry === 'string' ? '' : entry?.target, entry?.targetSets)
      const matched = matchMovement(name, options)
      if (matched) {
        counter.matched += 1
        const alt = options.find(option => option.id === entry?.altId && canonicalMovementId(option.id) !== canonicalMovementId(matched.id))
        return { id: matched.id, name: matched.name, target, targetSets: sets, isNew: false,
          ...(equipmentSupports(entry?.pointId, matched.id) ? { pointId: entry.pointId } : {}),
          ...(alt ? { altId: alt.id, altName: alt.name } : {}),
          ...(['shared','solo'].includes(entry?.group) ? { group: entry.group } : {}) }
      }
      if (!newMoves.some((move) => move.name === name)) newMoves.push({ name, target, targetSets: sets })
      return { id: '', name, target, targetSets: sets, isNew: true }
    })
    .filter(Boolean)
  return { title, isFreeDay, moves, ...(typeof raw?.note === "string" ? { note: raw.note } : {}), ...(shortName(raw?.manualTitle) ? { manualTitle: shortName(raw.manualTitle) } : {}) }
}

/**
 * 高容错解析：自动识别「整周方案」（days）与「单日计划」（moves / isFreeDay）。
 * 库里没有的动作不阻塞导入，记进 newMoves，确认导入时再建自定义动作。
 */
export function parsePlanText(text, { existingMovements = [], weekday = 1 } = {}) {
  const json = extractJson(text)
  if (!json || typeof json !== 'object') return { error: '没有识别到 JSON 计划，请把 AI 的回复整段粘贴进来' }
  const days = {}
  const newMoves = []
  const counter = { matched: 0 }
  const rawDays = Array.isArray(json.days) ? Object.fromEntries(json.days.map((day, index) => [index + 1, day])) : json.days
  if (rawDays && typeof rawDays === 'object') {
    for (const [key, raw] of Object.entries(rawDays)) {
      const day = weekdayOf(key)
      if (!day) continue
      days[day] = normalizeDay(raw, day, existingMovements, newMoves, counter)
    }
    if (!Object.keys(days).length) return { error: '没有识别到任何一天的计划' }
    return { mode: 'week', name: String(json.name ?? '').trim() || 'AI 周计划', days, newMoves, matchedCount: counter.matched, weekday: 0 }
  }
  if (Array.isArray(json.moves) || json.isFreeDay !== undefined) {
    days[weekday] = normalizeDay(json, weekday, existingMovements, newMoves, counter)
    return { mode: 'day', name: '', days, newMoves, matchedCount: counter.matched, weekday }
  }
  return { error: '没有识别到计划内容（需要 days 或 moves）' }
}

/**
 * 把解析结果写进文档：库里没有的动作建 custom 动作（返回 created，调用方逐个 touch('movement', id) 才能同步给另一台设备），
 * 整周模式另外生成一套未激活的新方案（保留旧方案随时切回），单日模式只返回那一天的数据。
 */
export function buildImport({ document, profileId, parsed, name = '' }) {
  const created = []
  let next = document
  const idByName = new Map()
  for (const move of parsed.newMoves || []) {
    const movement = makeMovement(move.name)
    next = withMovement(next, movement)
    created.push({ id: movement.id, name: movement.name })
    idByName.set(move.name, movement.id)
  }
  const days = {}
  for (const [key, day] of Object.entries(parsed.days)) {
    days[key] = {
      title: day.title,
      ...(day.manualTitle ? { manualTitle: day.manualTitle } : {}),
      isFreeDay: day.isFreeDay,
      ...(day.note ? { note: day.note } : {}),
      moves: uniqueDayMoves(day.moves.map(({ isNew, ...move }) => ({ ...move, id: move.id || idByName.get(move.name) || '' }))),
    }
  }
  if (parsed.mode === 'week') {
    const scheme = makeScheme({ profileId, name: name || parsed.name || 'AI 周计划', days, source: 'custom', active: false })
    return { document: { ...next, plans: [...next.plans, scheme] }, created, scheme, days }
  }
  return { document: next, created, scheme: null, days }
}
