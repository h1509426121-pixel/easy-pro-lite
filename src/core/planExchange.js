import { planTitle, shortName } from '../core/trainingTitle.js'
// AI 计划模板导出与粘贴导入的纯逻辑：不动数据库结构，只复用 schema-1 的 plans（planScheme）与 movements（custom:*）。
import { DAY_NAMES, addDays, localDate } from './date.js'
import { unifiedMovementCatalogEnabled, canonicalMovementId, movementOptions, trainingMovementKey, trainingMovementOptions, describeSet, movementName } from './movements.js'
import { movementAliases } from './movementAliases.js'
import { equipmentSupports, equipmentLabel } from './equipment.js'
import { EQUIPMENT_BY_ID } from './movements.js'
import { enabledArchiveIds, isMovementVariant, visibleMovementChoice } from './movementPresentation.js'
import { activeScheme, completePlanSetup, dayOfWeek, isCountablePlanSet, saveSchemeDay, schemesOf, targetSets, uniqueDayMoves } from './plans.js'
import { FREE_DAY } from '../data/planTemplates.js'
import { switchScheme, uniqueSchemeName } from '../state/session.js'
import { makeMovement, makeScheme, withMovement } from './schema.js'

const NAMES = ['一', '二', '三', '四', '五', '六', '日']

// 不能整段剥掉括号：宽握、窄握、暂停等会改变动作身份。只忽略已经写在
// 主名中的重复器材说明（如「平板杠铃卧推（杠铃）」），其余括号仅统一标点。
const keyOf = (text) => {
  const key = String(text ?? '').replace(/\s+/g, '').toLowerCase().replace(/（/g, '(').replace(/）/g, ')')
  const redundant = key.match(/^(.+)\((杠铃|哑铃|壶铃|绳索|自重)\)$/)
  return redundant && redundant[1].includes(redundant[2]) ? redundant[1] : key
}

/** 「周一 / 星期三 / 周天 / 3」都认；不根据任意句子中的一个字猜星期。 */
export function weekdayOf(key) {
  const text = String(key ?? '').trim()
  if (/^[1-7]$/.test(text)) return Number(text)
  const match = text.match(/^(?:周|星期|礼拜)?([一二三四五六日天])$/)
  if (!match) return 0
  return match[1] === '天' ? 7 : NAMES.indexOf(match[1]) + 1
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
 * AI 给的动作名对到库里已有的动作：精确 → 保留限定词的归一化名称或明确别名 → 都没有就返回 null（由调用方新建自定义动作）。
 * 命中的都是库里现成的 id，历史重量曲线与 📍 定位不会断。
 */
const movementCandidates = (name, options, document) => {
  const text = typeof name === 'string' ? name.trim() : ''
  if (!text) return []
  const exact = options.filter(option => option.name === text)
  const want = keyOf(text)
  const found = exact.length ? exact : want.length < 2 ? [] :
    options.filter(option => [option.name, ...movementAliases(option.trainingChoice ? trainingMovementKey(option.id, document) : option.id, document)].some(alias => keyOf(alias) === want))
  return [...new Map(found.map(option => [canonicalMovementId(option.id, document), option])).values()]
}

export function matchMovement(name, options = [], document) {
  const matches = movementCandidates(name, options, document)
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

const moveOf = (move, byId, gymMode, document, training) => {
  const id = canonicalMovementId(move.id, document)
  const lookup = id => byId.get(training ? trainingMovementKey(id, document) : canonicalMovementId(id, document))
  const listed = lookup(id)
  const generic = gymMode === 'generic'
  // An existing gym-bound scheme remains untouched. A generic AI prompt
  // describes an unresolved historical machine movement by name only.
  return { ...(!generic || (listed && (training || unifiedMovementCatalogEnabled(document) || !id.startsWith('equipment:'))) ? {id} : {}),
    name: listed?.name || move.name, ...normalizeTarget(move.target, targetSets(move)),
    ...(!generic && move.pointId ? { pointId: move.pointId } : {}),
    ...(move.altId && (!generic || lookup(move.altId)) ? { altId: unifiedMovementCatalogEnabled(document) ? canonicalMovementId(move.altId, document) : move.altId, altName: move.altName } : {}),
    ...(!generic && move.group ? { group: move.group } : {}) }
}

const daySample = (scheme, weekday, byId, gymMode, document, training) => {
  const day = dayOfWeek(scheme, weekday)
  return { title: planTitle(day), ...(shortName(day.manualTitle) ? { manualTitle: shortName(day.manualTitle) } : {}), isFreeDay: Boolean(day.isFreeDay), ...(day.note ? { note: day.note } : {}), moves: (day.moves || []).map(move => moveOf(move, byId, gymMode, document, training)) }
}

const weekSample = (scheme, byId, gymMode, document, training) => {
  const days = {}
  for (let weekday = 1; weekday <= 7; weekday += 1) days[weekday] = daySample(scheme, weekday, byId, gymMode, document, training)
  return { name: scheme?.name || 'AI 周计划', days }
}

/** 复制给 AI 的模板：只要求输出一段 JSON，附当前方案作参考与全部可用动作清单。 */
export function buildPlanPrompt({ document, mode = 'week', weekday = 1, scheme, gymMode, training = false }) {
  const enabled = enabledArchiveIds(document, scheme?.profileId)
  const used = new Set((document?.sets || []).filter(set => set.profileId === scheme?.profileId).map(set => canonicalMovementId(set.movementId, document)))
  for (const day of Object.values(scheme?.days || {})) for (const move of day?.moves || []) used.add(canonicalMovementId(move.id, document))
  const choices = training ? trainingMovementOptions : movementOptions
  const options = choices(document?.movements || [], { gymMode, document })
  const byId = new Map(options.map(option => [training ? trainingMovementKey(option.id, document) : canonicalMovementId(option.id, document), option]))
  const names = options
    .filter(option => visibleMovementChoice({ value: option.id, label: option.name }, '', enabled) && (!isMovementVariant(option.id) || used.has(option.id)))
    .map(option => option.name)
  const sample = mode === 'week' ? weekSample(scheme, byId, gymMode, document, training) : daySample(scheme, weekday, byId, gymMode, document, training)
  return [
    '你是我的健身教练，请按下面的要求给我一份训练计划。',
    '要求：只输出一段 JSON，不要任何解释文字；动作优先从文末清单里选，休息日设 "isFreeDay": true；每个动作写 name 和 target（target 写成「3 组 × 10–12 次」）；保留原动作时保留 id，改换或新增动作时勿沿用旧 id；同名动作需要 id。如果保留或修改 targetSets，必须与 target 中的组数一致；也可以删除 targetSets 只写 target。' + (gymMode === 'generic' ? '可保留原有 altId、altName，不要绑定某家健身房的固定器械编号。' : '可保留原有 pointId、altId、altName、group。'),
    `参考（我当前${mode === 'week' ? '在用的周计划' : `${DAY_NAMES[weekday]}的计划`}）：`,
    JSON.stringify(sample),
    '可用动作清单：',
    names.join('、'),
  ].join('\n')
}

const normalizeDay = (raw, weekday, options, newMoves, counter, rejectConflictingTargets, gymMode, document, portable = false, strictMetadata = false) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      (raw.moves !== undefined && !Array.isArray(raw.moves)) ||
      (raw.isFreeDay !== true && raw.moves === undefined) ||
      (raw.isFreeDay !== undefined && typeof raw.isFreeDay !== 'boolean')) {
    return { error: `${DAY_NAMES[weekday]}计划格式不正确，请检查 moves 和 isFreeDay` }
  }
  const isFreeDay = Boolean(raw.isFreeDay)
  const title = String(raw?.title ?? '').trim() || DAY_NAMES[weekday]
  const training = options.some(option => option.trainingChoice)
  const optionKey = id => training ? trainingMovementKey(id, document) : canonicalMovementId(id, document)
  const list = Array.isArray(raw?.moves) ? raw.moves : []
  const moves = list
    .map((entry) => {
      const name = typeof entry === 'string' ? entry.trim() : typeof entry?.name === 'string' ? entry.name.trim() : ''
      if (!name) return null
      const rawTarget = typeof entry === 'string' ? '' : entry?.target
      const leadingSets = String(rawTarget ?? '').trim().match(/^(\d+)\s*组/)
      const textSets = leadingSets ? Number(leadingSets[1]) : null
      const explicit = entry?.targetSets
      if (rejectConflictingTargets && Number.isInteger(explicit) && explicit > 0 && explicit <= 99 && textSets > 0 && textSets <= 99 && explicit !== textSets) {
        return { error: `${DAY_NAMES[weekday]}「${name}」的目标写了 ${textSets} 组，但 targetSets 是 ${explicit} 组，请统一后重新预览` }
      }
      const { target, targetSets: sets } = portable ? { target: String(rawTarget ?? '').trim(), targetSets: targetSets(entry) ?? undefined } : normalizeTarget(rawTarget, explicit)
      let matched
      if (entry?.id !== undefined) {
        if (gymMode === 'generic' && !training && !unifiedMovementCatalogEnabled(document) && String(entry.id).startsWith('equipment:')) return { error: `${DAY_NAMES[weekday]}「${name}」通用训练不绑定固定器械；请移除器械 id 后重试` }
        const id = optionKey(entry.id)
        matched = options.find(option => optionKey(option.id) === id)
        if (!matched || !movementCandidates(name, [matched], document).length) {
          return { error: `${DAY_NAMES[weekday]}「${name}」的 id 与现有动作不符，请检查；若是新动作请移除 id` }
        }
      } else {
        const candidates = movementCandidates(name, options, document)
        if (candidates.length > 1) return { error: `${DAY_NAMES[weekday]}「${name}」有同名或别名冲突，请指定原动作 id` }
        matched = candidates[0]
      }
      const strict=portable||strictMetadata
      const alternateKey=training||unifiedMovementCatalogEnabled(document)?optionKey:id=>id
      const ensureNew=(label,fields={})=>{
        const existing=newMoves.find(move=>keyOf(move.name)===keyOf(label))
        if(!existing)newMoves.push({name:label,...fields})
        return existing?.name??label
      }
      const invalidAlt=()=>({error:`${DAY_NAMES[weekday]}「${name}」的备选动作不存在或不匹配，请核对`})
      let alternate={}
      if(entry?.altId||(strict&&entry?.altName)){
        let alt=entry.altId&&options.find(option=>alternateKey(option.id)===alternateKey(entry.altId))
        const explicitAlt=Boolean(alt)
        if(alt&&matched&&optionKey(alt.id)===optionKey(matched.id)){
          if(strict)return invalidAlt()
          alt=null
        }
        if(alt&&strict&&entry.altName&&!movementCandidates(entry.altName,[alt],document).length)return invalidAlt()
        if(!alt&&strict){
          const altName=typeof entry.altName==='string'?entry.altName.trim():''
          // A foreign custom ID is not a local identity. Match an unambiguous
          // name or preview creation of a new ID, including alternate-only moves.
          if(!altName||altName.length>100||keyOf(altName)===keyOf(name)||options.some(o=>o.id===entry.altId)||document?.movements?.some(m=>m.id===entry.altId)||
            (entry.altId&&!(portable&&String(entry.altId).startsWith('custom:'))))return invalidAlt()
          const candidates=movementCandidates(altName,options,document)
          if(candidates.length>1)return invalidAlt()
          alt=candidates[0]
          if(alt&&matched&&optionKey(alt.id)===optionKey(matched.id))return invalidAlt()
          if(!alt)alternate={altName:ensureNew(altName),newAlternate:true}
        }
        if(alt)alternate={altId:training?canonicalMovementId(explicitAlt?entry.altId:alt.id,document):alt.id,altName:alt.name}
      }
      const group=(strict||gymMode!=='generic')&&['shared','solo'].includes(entry?.group)?{group:entry.group}:{}
      if (matched) {
        counter.matched += 1
        const keptId = training && entry?.id ? canonicalMovementId(entry.id,document) : matched.id
        if(strict&&entry?.pointId&&!equipmentSupports(entry.pointId,matched.id,document))return {error:`${DAY_NAMES[weekday]}「${name}」的器械与动作不匹配`}
        return {id:keptId,name:matched.name,target,targetSets:sets,isNew:false,
          ...((strict||gymMode!=='generic')&&equipmentSupports(entry?.pointId,matched.id,document)?{pointId:entry.pointId}:{}),...alternate,...group}
      }
      if(strict&&entry?.pointId)return {error:`${DAY_NAMES[weekday]}「${name}」的自定义器械需要先核对`}
      const localName=ensureNew(name,{target,targetSets:sets})
      return {id:'',name:localName,target,targetSets:sets,isNew:true,...alternate,...group}
    })
  const seen = new Set()
  for (const move of moves) {
    if (!move) return { error: `${DAY_NAMES[weekday]}有动作缺少名称` }
    if (move.error) return move
    const identity = move.isNew ? 'new:' + keyOf(move.name) : 'id:' + optionKey(move.id)
    if (seen.has(identity)) return { error: `${DAY_NAMES[weekday]}动作重复：${move.name}。请合并目标或补充变式名称` }
    seen.add(identity)
  }
  return { title, isFreeDay, moves, ...(typeof raw.category === 'string' ? {category:raw.category} : {}), ...(typeof raw?.note === "string" ? { note: raw.note } : {}), ...(shortName(raw?.manualTitle) ? { manualTitle: shortName(raw.manualTitle) } : {}) }
}

/**
 * 高容错解析：自动识别「整周方案」（days）与「单日计划」（moves / isFreeDay）。
 * 库里没有的动作不阻塞导入，记进 newMoves，确认导入时再建自定义动作。
 */
// 保持旧调用方默认按有效 targetSets 归一的合同；实际人工导入预览与确认都采用严格冲突防护。
export function parsePlanText(text, { existingMovements = [], weekday = 1, rejectConflictingTargets = false, gymMode, document, portable = false, strictMetadata = false } = {}) {
  const json = extractJson(text)
  if (!json || typeof json !== 'object') return { error: '没有识别到 JSON 计划，请把 AI 的回复整段粘贴进来' }
  const days = {}
  const newMoves = []
  const counter = { matched: 0 }
  const rawDays = Array.isArray(json.days) ? Object.fromEntries(json.days.map((day, index) => [index + 1, day])) : json.days
  if (rawDays && typeof rawDays === 'object') {
    for (const [key, raw] of Object.entries(rawDays)) {
      const day = weekdayOf(key)
      if (!day) return { error: `无法识别星期「${key}」，请使用周一至周日或 1–7` }
      if (days[day]) return { error: `${DAY_NAMES[day]}重复，请保留一份计划` }
      days[day] = normalizeDay(raw, day, existingMovements, newMoves, counter, rejectConflictingTargets, gymMode, document, portable, strictMetadata)
      if (days[day].error) return { error: days[day].error }
    }
    if (!Object.keys(days).length) return { error: '没有识别到任何一天的计划' }
    return { mode: 'week', name: String(json.name ?? '').trim() || 'AI 周计划', days, newMoves, matchedCount: counter.matched, weekday: 0 }
  }
  if (Array.isArray(json.moves) || json.isFreeDay !== undefined) {
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) return { error: '单日导入的目标星期无效' }
    days[weekday] = normalizeDay(json, weekday, existingMovements, newMoves, counter, rejectConflictingTargets, gymMode, document, portable, strictMetadata)
    if (days[weekday].error) return { error: days[weekday].error }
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
      ...(typeof day.category === 'string' ? {category:day.category} : {}),
      isFreeDay: day.isFreeDay,
      ...(day.note ? { note: day.note } : {}),
      moves: uniqueDayMoves(day.moves.map(({ isNew, newAlternate, ...move }) => ({ ...move, id: move.id || idByName.get(move.name) || '', ...(newAlternate?{altId:idByName.get(move.altName)||''}:{}) }))),
    }
  }
  if (parsed.mode === 'week') {
    const scheme = makeScheme({ profileId, name: name || parsed.name || 'AI 周计划', days, source: 'custom', active: false })
    return { document: { ...next, plans: [...next.plans, scheme] }, created, scheme, days }
  }
  return { document: next, created, scheme: null, days }
}


// 在创建自定义动作前检查目标仍存在，且预览后该天没有被再次修改。
// 保持 buildImport 作为仅展开数据的接口；提交单日计划必须走这个原子操作。
export function applyDayImport(input) {
  const { document, profileId, schemeId, parsed } = input
  const target = schemesOf(document, profileId).find(plan => plan.id === schemeId)
  const fail = error => ({ error, document, created: [] })
  if (!target || parsed?.mode !== 'day') return fail('原方案已变更或已删除，请关闭后重新选择')
  if ('expectedDay' in input && JSON.stringify(target.days?.[parsed.weekday]) !== JSON.stringify(input.expectedDay)) {
    return fail('该日计划已发生变化，请重新预览后确认')
  }
  const result = buildImport({ document, profileId, parsed })
  return { ...result, document: saveSchemeDay(result.document, schemeId, parsed.weekday, result.days[parsed.weekday]) }
}

/** The one user-facing importer: only a plan is accepted, never an account
 * backup. Portable files and AI text share matching, preview, and commit. */
export function parseUnifiedPlan(text, options = {}) {
  const fail = error => ({error})
  if (typeof text !== 'string' || text.length > 1000000) return fail('计划内容过大，请使用小于 1 MB 的计划')
  const json = extractJson(text)
  if (!json || Array.isArray(json)) return fail('没有识别到计划，请粘贴 AI 生成的计划或选择文件')
  if (['profiles','sets','plans','sports','bodyStats','document','ownerId','_tombstones'].some(key=>Object.hasOwn(json,key)))
    return fail('请选择单独的计划，完整备份请在账号与备份中恢复')
  const portable = json.format === 'easy-pro-week-v1'
  if (Object.hasOwn(json,'format') && !portable) return fail('不支持的计划文件格式')
  if (portable) {
    if (!json.days || typeof json.days !== 'object' || Array.isArray(json.days) || Object.keys(json.days).length !== 7 || typeof json.name !== 'string' || !json.name.trim() || json.name.length > 100) return fail('周计划文件格式不完整')
    for(let i=1;i<=7;i++){
      const day=json.days[i]
      if(!day||!Array.isArray(day.moves)||day.moves.length>80||
        (day.isFreeDay!==undefined&&typeof day.isFreeDay!=='boolean')||
        ['title','note','category','manualTitle'].some(k=>day[k]!==undefined&&typeof day[k]!=='string')) return fail('周计划文件格式不完整')
      for(const m of day.moves){
        if(!m||typeof m.id!=='string'||!/^(preset|custom|equipment):.+/.test(m.id)||m.id.length>180||typeof m.name!=='string'||!m.name.trim()||m.name.length>100||
          (m.target!==undefined&&(typeof m.target!=='string'||m.target.length>120))||
          (m.targetSets!==undefined&&(!Number.isInteger(m.targetSets)||m.targetSets<1||m.targetSets>99))||
          (m.altId!==undefined&&(typeof m.altId!=='string'||! /^(preset|custom|equipment):.+/.test(m.altId)||m.altId.length>180))||
          (m.altName!==undefined&&(typeof m.altName!=='string'||m.altName.length>100))||
          (m.pointId!==undefined&&(typeof m.pointId!=='string'||m.pointId.length>180))) return fail('周计划动作格式不完整')
        const count=String(m.target??'').match(/^(\d+)\s*组/)
        if(count&&(Number(count[1])<1||Number(count[1])>99||(m.targetSets!==undefined&&m.targetSets!==Number(count[1])))) return fail('周计划目标组数不一致')
        // Unknown portable custom IDs are never imported as foreign identity.
        // Resolve by the same unique name matcher, or preview a new local ID.
        if(m.id.startsWith('custom:') && !options.existingMovements?.some(x=>x.id===m.id)){
          if(options.document?.movements?.some(x=>x.id===m.id))return fail('本机已有同一自定义动作，但当前无法匹配，请核对')
          delete m.id
        }
      }
      if(day.isFreeDay===undefined) day.isFreeDay=day.moves.length===0
    }
  }
  const rawDays=json.days&&typeof json.days==='object'?Object.values(json.days):[json]
  if(rawDays.length>7||rawDays.some(day=>!day||Array.isArray(day)||typeof day!=='object'||(Array.isArray(day.moves)&&day.moves.length>80)))return fail('计划日期或动作数量不正确')
  for(const day of rawDays){
    if(day.moves!==undefined&&!Array.isArray(day.moves))return fail('动作格式不正确')
    for(const entry of day.moves||[]){
      if(typeof entry==='string'){if(entry.length>100)return fail('动作名称过长');continue}
      if(!entry||typeof entry!=='object')return fail('动作格式不正确')
      if(typeof entry.name!=='string'||entry.name.length>100)return fail('动作名称不正确')
      if(entry.targetSets!==undefined&&(!Number.isInteger(entry.targetSets)||entry.targetSets<1||entry.targetSets>99))return fail('目标组数应为 1–99')
      const leading=String(entry.target??'').match(/^(\d+)\s*组/)
      if(leading&&(Number(leading[1])<1||Number(leading[1])>99))return fail('目标组数应为 1–99')
    }
  }
  let weekday=options.weekday ?? 1
  if(!json.days && Object.hasOwn(json,'weekday')){
    const specified=weekdayOf(json.weekday)
    if(!specified||(options.scope==='day'&&specified!==weekday))return fail('单日计划与当前选中的星期不一致')
    weekday=specified
  }
  const result=parsePlanText(JSON.stringify(json),{...options,weekday,portable,strictMetadata:true,rejectConflictingTargets:true})
  if(result.error)return result
  if(options.scope==='day'&&(result.mode!=='day'||result.weekday!==options.weekday))return fail('请导入当前星期的单日计划')
  if(result.mode==='week'){
    if(result.name.length>100)return fail('方案名称最多 100 字')
    const missing=[]
    for(let i=1;i<=7;i++)if(!result.days[i]){missing.push(i);result.days[i]={...FREE_DAY,moves:[]}}
    result.missingDays=missing
  }
  return result
}

/** Commit only after preview, with exact owner and selected day checked.
 * All week imports produce a new plan with a unique name, regardless of input. */
export function applyUnifiedImport({document,profileId,schemeId,parsed,expectedDay,today=localDate()}){
  const fail=error=>({error,document,created:[]})
  if(!document.profiles.some(p=>p.id===profileId&&!p.archived)||!parsed||parsed.error)return fail('训练人或计划已经变化')
  if(parsed.mode==='day'){
    const result=applyDayImport({document,profileId,schemeId,parsed,expectedDay})
    return result.error?result:{...result,document:completePlanSetup(result.document,profileId)}
  }
  if(parsed.mode!=='week')return fail('无效计划')
  const old=activeScheme(document,profileId)
  const name=uniqueSchemeName(schemesOf(document,profileId),parsed.name)
  const result=buildImport({document,profileId,parsed,name})
  let next=switchScheme(result.document,result.scheme.id)
  if(old)next={...next,plans:next.plans.map(p=>p.id===result.scheme.id?{...p,weekStart:today,previousSchemeId:old.id}:p)}
  return {...result,document:completePlanSetup(next,profileId)}
}

/** Clipboard only: no network, no account identifiers or other trainers. */
export function buildTrainingPlanPrompt({document,profileId,scheme,gymMode,today=localDate()}){
  const first=addDays(today,-27)
  const own=(document.sets||[]).filter(s=>s.profileId===profileId&&s.day>=first&&s.day<=today&&isCountablePlanSet(s))
  const series=new Map()
  for(const s of [...own].sort((a,b)=>String(a.day).localeCompare(String(b.day))||String(a.createdAt||'').localeCompare(String(b.createdAt||'')))){
    const key=JSON.stringify([s.movementId,s.equipmentId||'',s.mode,s.loadContext||'',!!s.perSide])
    const old=series.get(key)
    const groups=old?.day===s.day?[...old.groups,describeSet(s)]:[describeSet(s)]
    series.set(key,{day:s.day,name:movementName(s.movementId,document.movements),equipment:EQUIPMENT_BY_ID[s.equipmentId]?equipmentLabel(EQUIPMENT_BY_ID[s.equipmentId]):'',groups})
  }
  const lines=[...series.values()].sort((a,b)=>b.day.localeCompare(a.day)).slice(0,120).map(s=>`${s.name}${s.equipment?'（'+s.equipment+'）':''}，${s.day}：${s.groups.slice(-12).join('；')}`)
  const ownScheme=scheme?.profileId===profileId?{...scheme,name:'我的周计划'}:undefined
  const knownCustom=new Set(own.map(s=>s.movementId))
  for(const day of Object.values(ownScheme?.days||{}))for(const move of day.moves||[]){knownCustom.add(move.id);if(move.altId)knownCustom.add(move.altId)}
  const prompt=buildPlanPrompt({document:{...document,profiles:(document.profiles||[]).filter(p=>p.id===profileId),plans:ownScheme?[ownScheme]:[],sets:own,movements:(document.movements||[]).filter(m=>knownCustom.has(m.id))},scheme:ownScheme,gymMode,training:true})
  return [prompt,'最近四周有效正式组（不同器械、计重方式独立参考，不跨条件比较）：',`${new Set(own.map(s=>s.day)).size} 个训练日，${own.length} 组`,...lines,'请根据我的额外需求调整；不要修改历史数据。'].join('\n')
}
