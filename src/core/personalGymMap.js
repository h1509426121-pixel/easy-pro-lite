// Optional, private profile-owned map. A tile is a recording shortcut and a
// position only; it never changes a previously saved station or load context.
import { canonicalMovementId, personalGymMovementIdentity, movementName, MODE_ORDER } from './movements.js'
import { loadContextOf, machineContext, FREE_WEIGHT_CONTEXT, hasUncertainLoadNote, knownMachineContexts } from './loadContext.js'
import { orderedSets } from './setReference.js'

export const PERSONAL_GYM_COLUMNS=3
export const PERSONAL_GYM_ROWS=16
export const PERSONAL_GYM_LIMIT=PERSONAL_GYM_COLUMNS*PERSONAL_GYM_ROWS
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)
const shape=(value, keys)=>plain(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key))
const safeName=value=>typeof value==='string'&&value.trim()===value&&[...value].length>0&&[...value].length<=40&&!/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u.test(value)
const safeMovement=value=>typeof value==='string'&&/^(preset|equipment|custom):[A-Za-z0-9][A-Za-z0-9:_-]{0,159}$/.test(value)
const safeStationId=value=>typeof value==='string'&&/^gym-station:[A-Za-z0-9_-]{1,80}$/.test(value)
const pos=(x,y)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&x<PERSONAL_GYM_COLUMNS&&y>=0&&y<PERSONAL_GYM_ROWS
const slotKey=(x,y)=>y*PERSONAL_GYM_COLUMNS+x
const contextKey=(movementId,context,mode)=>JSON.stringify([personalGymMovementIdentity(movementId),context,mode==='body'?'body':'weighted'])
const tileKey=tile=>contextKey(tile.movementId,tile.loadContext,tile.mode)
const tileContext=tile=>loadContextOf({movementId:tile.movementId,mode:tile.mode,loadContext:tile.loadContext})
export const emptyPersonalGymMap=()=>({version:1,stations:[]})

export function validatePersonalGymMap(map){
  if(!shape(map,['version','stations'])||map.version!==1||!Array.isArray(map.stations)||map.stations.length>PERSONAL_GYM_LIMIT)return false
  const ids=new Set(),positions=new Set(),contexts=new Set()
  for(const tile of map.stations){
    if(!shape(tile,['id','movementId','label','loadContext','mode','x','y'])||!safeStationId(tile.id)||!safeMovement(tile.movementId)||!safeName(tile.label)||
      !MODE_ORDER.includes(tile.mode)||typeof tile.loadContext!=='string'||!pos(tile.x,tile.y))return false
    if(tile.mode==='body'?tile.loadContext!=='':!tile.loadContext||tileContext(tile)!==tile.loadContext)return false
    if(tile.loadContext.startsWith('machine:')&&machineContext(tile.label)!==tile.loadContext)return false
    const xy=slotKey(tile.x,tile.y),ctx=tileKey(tile)
    if(ids.has(tile.id)||positions.has(xy)||contexts.has(ctx))return false
    ids.add(tile.id);positions.add(xy);contexts.add(ctx)
  }
  return true
}
export const personalGymMapFor=profile=>profile?.gymMode==='generic'&&validatePersonalGymMap(profile.gymMap)?profile.gymMap:emptyPersonalGymMap()

/** Build choices only from own actual records. Do not infer a machine from the
 * old venue's station IDs, from an unlabelled record, or from a future date. */
export function personalGymCandidates(document,profileId,day){
  const profile=document?.profiles?.find(p=>p.id===profileId)
  if(profile?.gymMode!=='generic')return []
  const rows=orderedSets((document.sets||[]).filter(row=>row.profileId===profileId&&!row.equipmentId&&row.day<=day&&safeMovement(row.movementId)&&MODE_ORDER.includes(row.mode)))
    .sort((a,b)=>a.day.localeCompare(b.day)).reverse()
  const candidates=new Map(),knownContexts=new Map()
  for(const row of rows){
    const movementId=canonicalMovementId(row.movementId, document),mode=row.mode,loadContext=loadContextOf(row)
    if(!safeMovement(movementId))continue
    const name=movementName(movementId,document.movements||[])
    if(!safeName(name)||name==='未命名动作'||name==='自定义动作')continue
    const key=contextKey(movementId,loadContext,mode)
    if(loadContext.startsWith('machine:')){
      if(!knownContexts.has(movementId))knownContexts.set(movementId,new Set())
      knownContexts.get(movementId).add(loadContext)
    }
    // A complete recent unlabelled set may be READ on the naming screen.
    // Never persist an inferred machine, copy a load, or cross counting modes.
    const reference=!row.equipmentId&&!row.loadContext&&row.mode!=='body'&&
      Number.isFinite(row.weight)&&row.weight>=0&&Number.isInteger(row.reps)&&row.reps>0
      ? {day:row.day,movementId:row.movementId,mode:row.mode,weight:row.weight,reps:row.reps,perSide:Boolean(row.perSide),...(hasUncertainLoadNote(row)?{uncertain:true}:{})} : null
    if(candidates.has(key)){
      const existing=candidates.get(key)
      if(existing.needsLabel&&!existing.reference&&reference&&existing.mode===mode)existing.reference=reference
      continue
    }
    const label=loadContext.startsWith('machine:')?loadContext.slice(8):name
    candidates.set(key,{key,movementId,name,label,loadContext,mode,needsLabel:!loadContext&&mode!=='body',...(reference?{reference}:{})})
  }
  const registered=new Set(personalGymMapFor(profile).stations.map(tileKey))
  return [...candidates.values()].filter(c=>!registered.has(c.key)).map(c=>({...c,usedContexts:[...(knownContexts.get(c.movementId)||[])]}))
}

const defaultStationId=()=>{
  const c=globalThis.crypto
  if(c?.randomUUID)return 'gym-station:'+c.randomUUID()
  const bytes=new Uint8Array(16)
  if(c?.getRandomValues)c.getRandomValues(bytes)
  else for(let i=0;i<16;i++)bytes[i]=Math.floor(Math.random()*256)
  return 'gym-station:'+Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')
}

export function addPersonalStation(map,candidate,{label='',id=defaultStationId()}={}){
  if(!validatePersonalGymMap(map)||!candidate||map.stations.length===PERSONAL_GYM_LIMIT)return null
  const {movementId,mode}=candidate
  // Unknown prior load is not labelled retroactively. Naming this newly
  // added station must not silently bind it to a previously known context.
  let loadContext=candidate.loadContext
  if(candidate.needsLabel){
    if(!safeName(label))return null
    loadContext=machineContext(label)
    if((candidate.usedContexts||[]).includes(loadContext))return null
  }else label=candidate.label
  const occupied=new Set(map.stations.map(s=>slotKey(s.x,s.y)))
  const index=Array.from({length:PERSONAL_GYM_LIMIT},(_,i)=>i).find(i=>!occupied.has(i))
  const tile={id,movementId,label,loadContext,mode,x:index%PERSONAL_GYM_COLUMNS,y:Math.floor(index/PERSONAL_GYM_COLUMNS)}
  const next={...map,stations:[...map.stations,tile]}
  return validatePersonalGymMap(next)?next:null
}

export function movePersonalStation(map,id,x,y){
  if(!validatePersonalGymMap(map)||!pos(x,y))return null
  const selected=map.stations.find(tile=>tile.id===id)
  if(!selected)return null
  const target=map.stations.find(tile=>tile.x===x&&tile.y===y)
  if(target===selected)return map
  const next={...map,stations:map.stations.map(tile=>tile===selected?{...tile,x,y}:tile===target?{...tile,x:selected.x,y:selected.y}:tile)}
  return validatePersonalGymMap(next)?next:null
}
export function removePersonalStation(map,id){
  if(!validatePersonalGymMap(map)||!map.stations.some(tile=>tile.id===id))return null
  return {...map,stations:map.stations.filter(tile=>tile.id!==id)}
}

export function updatePersonalGymMap(document,profileId,map){
  const profile=document?.profiles?.find(p=>p.id===profileId)
  if(profile?.gymMode!=='generic'||!validatePersonalGymMap(map))return null
  return {...document,profiles:document.profiles.map(p=>p===profile?{...p,gymMap:map}:p)}
}

/** Start only from a tile actually stored under the current profile. Preserve
 * the last explicit comparable mode for that same action and machine. */
export function personalStationContext(document,profileId,tile,day){
  const profile=document?.profiles?.find(p=>p.id===profileId)
  const saved=personalGymMapFor(profile).stations.find(t=>t.id===tile?.id)
  if(!saved)return null
  const rows=orderedSets((document.sets||[]).filter(row=>row.profileId===profileId&&!row.equipmentId&&row.day<=day&&
    canonicalMovementId(row.movementId, document)===canonicalMovementId(saved.movementId, document)&&loadContextOf(row)===saved.loadContext&&
    !hasUncertainLoadNote(row)&&MODE_ORDER.includes(row.mode)&&(saved.mode==='body'?row.mode==='body':row.mode!=='body')))
    .sort((a,b)=>a.day.localeCompare(b.day))
  return {movementId:saved.movementId,day,loadContext:saved.loadContext,initialMode:rows.at(-1)?.mode||saved.mode,personalGym:true}
}

/** All explicitly named stations belonging to this action and profile are choices,
 * even before their first recorded set. A choice is not an inference about history. */
export function personalMachineChoices(document,profileId,movementId,day){
  const profile=document.profiles?.find(p=>p.id===profileId)
  if(!profile)return []
  const choices=new Map(knownMachineContexts(document.sets||[],{profileId,movementId,day}).map(c=>[c.value,c]))
  for(const tile of personalGymMapFor(profile).stations){
    if(!tile.loadContext.startsWith('machine:')||
      canonicalMovementId(tile.movementId,document)!==canonicalMovementId(movementId,document))continue
    const context=personalStationContext(document,profileId,tile,day)
    choices.set(tile.loadContext,{value:tile.loadContext,label:tile.label,mode:context.initialMode})
  }
  return [...choices.values()]
}
