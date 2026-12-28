import {readWeek} from './planFile.js'
import {revision} from '../data/weekRevision.js'
import {localDate} from './date.js'

export const revisionKey = 'easy-pro.local.week.20261228'
const start = '2026-12-28'
const priorStart = '2026-12-21'

// The four old random identifiers scope this one-time offline update. They are
// NOT authentication or an access token. Never transmit them or open a room.
async function openRevision(old) {
  if (!globalThis.crypto?.subtle) return null
  const identity=old.map(p=>p.profileId+'@'+p.id).sort().join('|')
  const bytes=Uint8Array.from(atob(revision),c=>c.charCodeAt(0))
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('weekly-update-v1:'+identity))
  const key=await crypto.subtle.importKey('raw',digest,'AES-GCM',false,['decrypt'])
  try {
    const content=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},key,bytes.slice(12))
    return JSON.parse(new TextDecoder().decode(content))
  } catch { return null }
}

function unchanged(plan, prior) {
  return prior.length===7 && prior.every((moves,i)=>{
    const day=plan.days?.[i+1]
    return day && !day.note && Boolean(day.isFreeDay)===!moves.length &&
      day.moves?.length===moves.length && moves.every(([name,target],j)=>{
        const move=day.moves[j]
        return move.name===name && move.target===target &&
          (move.targetSets==null || move.targetSets===parseInt(target,10))
      })
  })
}

export async function revisedWeeks(doc, today=localDate(), resolve=openRevision) {
  if (today<start || doc.profiles.length!==2 || doc.profiles.some(p=>p.archived)) return doc
  const plans=doc.plans.filter(p=>p.entryType==='planScheme')
  const old=plans.filter(p=>p.weekStart===priorStart)
  if (old.length!==2 || new Set(old.map(p=>p.profileId)).size!==2) return doc
  const updates=await resolve(old)
  if (!updates || updates.length!==2) return doc
  const add=[]
  const retired=new Set()
  const stamp=new Date().toISOString()
  for (const u of updates) {
    const profile=doc.profiles.find(p=>p.id===u.profile)
    const prev=old.find(p=>p.id===u.old && p.profileId===u.profile)
    if (!profile || !prev?.active || prev.archived || !unchanged(prev,u.prior)) continue
    const name=profile.name+' · 每周四练'
    if (plans.some(p=>p.profileId===profile.id && (p.id===u.next || p.name===name || p.weekStart>=start))) continue
    if (Object.keys(doc._tombstones||{}).some(key=>key.includes(u.next))) continue
    const week=readWeek(JSON.stringify({format:'easy-pro-week-v1',name,days:u.days}),doc)
    retired.add(prev)
    add.push({...week,id:u.next,entryType:'planScheme',profileId:profile.id,source:'custom',
      active:true,updatedAt:stamp,weekStart:start,previousSchemeId:prev.id})
  }
  if (!add.length) return doc
  return {...doc,plans:[...doc.plans.map(p=>retired.has(p)?{...p,active:false,updatedAt:stamp}:p),...add]}
}
