import { activeScheme, targetSets } from './plans.js'
import { FREE_DAY } from '../data/planTemplates.js'
import { shortName } from './trainingTitle.js'
import { makeScheme } from './schema.js'
import { movementName } from './movements.js'
import { localDate } from './date.js'

const format = 'easy-pro-week-v1'
export const weekdays = [1,2,3,4,5,6,7]
function check(ok) { if (!ok) throw Error('周计划格式不完整，请检查文件。') }
function field(value, max, required = false) {
  check(typeof value === 'string' && value.length <= max && (!required || value.trim()))
  return value.trim()
}
// Only the schedule travels. Never import ownership, history, timestamps or sync metadata.
function cleanDays(input, doc, fillMissing = false) {
  check(input && typeof input === 'object' && !Array.isArray(input))
  const days = {}
  for (const i of weekdays) {
    const d = input[i] || (fillMissing ? FREE_DAY : null)
    check(d && Array.isArray(d.moves) && d.moves.length <= 80)
    const seen = new Set()
    const moves = d.moves.map(m => {
      check(m && typeof m === 'object')
      let id = field(m.id, 180, true)
      const name = field(m.name || movementName(id, doc.movements), 100, true)
      if (!fillMissing && id.startsWith('custom:') && !doc.movements.some(x=>x.id===id && x.name===name)) {
        const matches = doc.movements.filter(x=>x.name===name)
        if (matches.length !== 1) throw Error('本机找不到对应自定义动作，请先添加「'+name+'」。')
        id = matches[0].id
      }
      const label = movementName(id,doc.movements)
      check(/^(preset|custom|equipment):.+/.test(id) && ((fillMissing&&id.startsWith('custom:'))||(label&&label!=='未命名动作')) && !seen.has(id))
      seen.add(id)
      const target = field(m.target ?? '',120)
      const count = targetSets(m)
      if (m.targetSets != null) check(m.targetSets === count && count > 0)
      if (/^\d+\s*组/.test(target)) check(count && parseInt(target,10)===count)
      return { id, name, group:m.group==='solo'?'solo':'shared', target, ...(count ? {targetSets:count} : {}),
        ...(m.pointId ? {pointId:field(m.pointId,180,true)} : {}),
        ...(m.altId ? {altId:field(m.altId,180,true), ...(m.altName ? {altName:field(m.altName,100,true)} : {})} : {}) }
    })
    days[i] = {title:field(d.title ?? '',100),category:field(d.category ?? '',60),
      note:field(d.note ?? '',1500),isFreeDay:typeof d.isFreeDay === 'boolean' ? d.isFreeDay : !moves.length,
      ...(shortName(d.manualTitle) ? {manualTitle:shortName(d.manualTitle)} : {}), moves}
  }
  return days
}
export function weekFile(doc, profileId) {
  const plan = activeScheme(doc, profileId)
  if (!plan) throw Error('请先创建周计划。')
  return JSON.stringify({format,name:plan.name,days:cleanDays(plan.days,doc,true)},null,2)
}
export function readWeek(text, doc) {
  if (typeof text!=='string' || text.length > 1000000) throw Error('周计划文件过大。')
  let data
  try {data=JSON.parse(text)} catch {throw Error('请使用 JSON 周计划文件。')}
  if(data?.format!==format || data.profiles || data.sets || data.plans) throw Error('请选择单独的周计划文件，完整备份请在「从文件恢复」中查看。')
  return {name:field(data.name,100,true),days:cleanDays(data.days,doc)}
}
export function addWeek(doc, profileId, week) {
  check(doc.profiles.some(p=>p.id===profileId && !p.archived))
  const old = activeScheme(doc,profileId)
  const same = doc.plans.find(p=>p.profileId===profileId && !p.archived && p.entryType==='planScheme' && p.name===week.name)
  if (same) throw Error('已有同名周计划，请先核对或重命名。')
  const next = makeScheme({profileId,...week,active:true})
  if(old) {next.weekStart=localDate();next.previousSchemeId=old.id}
  return {...doc,plans:[...doc.plans.map(p=>p.profileId===profileId && p.active && p.entryType==='planScheme'
    ? {...p,active:false,updatedAt:next.updatedAt} : p),next]}
}
export function rangeOf(doc) {
  const dates = [...doc.sets,...doc.sports,...doc.bodyStats].map(r=>r.day).filter(Boolean).sort()
  return dates.length ? dates[0]+' 至 '+dates[dates.length-1] : '暂无记录'
}
