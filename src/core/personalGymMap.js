// Optional, private profile-owned map. A tile is a recording shortcut and a
// position only; it never changes a previously saved station or load context.
import { canonicalMovementId, personalGymMovementIdentity, movementName, MODE_ORDER, trainingMovementOptions, trainingDefaultMode } from './movements.js'
import { loadContextOf, machineContext, FREE_WEIGHT_CONTEXT, standardFreeWeight, hasUncertainLoadNote, knownMachineContexts } from './loadContext.js'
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

// The common station catalogue is only a list of prospective shortcuts. It
// uses the same training catalogue as workout/plan pickers, never a physical
// position or assumption about past sets. Equipment names are display labels.
const commonStationNames={
  'preset:bench-press':'卧推架','preset:barbell-squat':'深蹲架',
  'preset:machine-chest-press':'推胸机','preset:machine-shoulder-press':'推肩机',
  'preset:lat-pulldown':'高位下拉机','preset:leg-press':'腿举机',
  'preset:seated-cable-row':'坐姿划船机','preset:pec-deck-fly':'蝴蝶机',
  'preset:machine-reverse-fly':'反向飞鸟机','preset:leg-extension':'腿屈伸机',
  'preset:seated-leg-curl':'腿弯举机','preset:lying-leg-curl':'俯卧腿弯举机',
  'preset:hip-adduction':'髋内收机','preset:hip-abduction':'髋外展机',
  'preset:machine-hip-thrust':'臀推机','preset:hack-squat':'哈克深蹲机',
  'preset:assisted-pull-up':'助力引体机','preset:assisted-dip':'助力双杠机',
}
const commonPriority=[
  'preset:bench-press','preset:machine-chest-press','preset:lat-pulldown',
  'preset:seated-cable-row','preset:leg-press','preset:leg-extension',
  'preset:seated-leg-curl','preset:dumbbell-shoulder-press','preset:machine-shoulder-press',
  'preset:barbell-squat','preset:deadlift','preset:dumbbell-curl','preset:triceps-pushdown',
  'preset:smith-squat','preset:pec-deck-fly','preset:hip-abduction',
  'preset:hip-adduction','preset:pull-up','preset:plank',
]
export function personalGymAddChoices(document,profileId,day){
  const profile=document?.profiles?.find(p=>p.id===profileId)
  if(profile?.gymMode!=='generic')return []
  const map=personalGymMapFor(profile), recent=personalGymCandidates(document,profileId,day)
  // A named prior machine is just one possible location. Keep a prospective
  // new location available without requiring the user to map the old machine.
  // An unmarked/free/body candidate already provides the appropriate shortcut.
  const represented=new Set(recent.filter(c=>!c.loadContext.startsWith('machine:')).map(c=>personalGymMovementIdentity(c.movementId)))
  const registered=new Set(map.stations.map(tileKey))
  // Do not let a newly named shortcut collide with a machine recorded on a
  // different day (including a future-dated row). No names from other owners.
  const machineContexts=new Map()
  const addContext=(id,context)=>{
    if(!context.startsWith('machine:'))return
    const logical=personalGymMovementIdentity(id)
    if(!machineContexts.has(logical))machineContexts.set(logical,new Set())
    machineContexts.get(logical).add(context)
  }
  for(const row of document.sets||[])if(row.profileId===profileId)addContext(row.movementId,loadContextOf(row))
  for(const tile of map.stations)addContext(tile.movementId,tile.loadContext)
  const usedFor=id=>[...(machineContexts.get(personalGymMovementIdentity(id))||[])]
  const common=trainingMovementOptions(document.movements||[],{document}).map(({id,name})=>{
    const movementId=personalGymMovementIdentity(id)
    if(!safeMovement(movementId)||!safeName(name)||represented.has(movementId))return null
    const mode=trainingDefaultMode(movementId)
    const context=standardFreeWeight(movementId,mode)?FREE_WEIGHT_CONTEXT:''
    const key=contextKey(movementId,context,mode)
    if(registered.has(key))return null
    const needsLabel=!context&&mode!=='body',usedContexts=usedFor(movementId)
    const preferred=commonStationNames[movementId]||name
    let label=preferred,suffix=2
    while(needsLabel&&usedContexts.includes(machineContext(label))){
      const ending=' '+suffix++
      label=[...preferred].slice(0,40-ending.length).join('')+ending
    }
    return {key,movementId,name,label,loadContext:context,mode,needsLabel,usedContexts}
  }).filter(Boolean)
  const priority=id=>commonPriority.includes(id)?commonPriority.indexOf(id):commonPriority.length
  const unique=new Map()
  for(const candidate of [...recent.map(c=>({...c,recent:true,usedContexts:usedFor(c.movementId)})),...common.sort((a,b)=>priority(a.movementId)-priority(b.movementId))]){
    if(!unique.has(candidate.key))unique.set(candidate.key,candidate)
  }
  return [...unique.values()]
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
  }else if(typeof loadContext!=='string')return null
  else if(loadContext.startsWith('machine:'))label=candidate.label
  else label=label||candidate.label
  const occupied=new Set(map.stations.map(s=>slotKey(s.x,s.y)))
  const index=Array.from({length:PERSONAL_GYM_LIMIT},(_,i)=>i).find(i=>!occupied.has(i))
  const tile={id,movementId,label,loadContext,mode,x:index%PERSONAL_GYM_COLUMNS,y:Math.floor(index/PERSONAL_GYM_COLUMNS)}
  const next={...map,stations:[...map.stations,tile]}
  return validatePersonalGymMap(next)?next:null
}

/** Batch save is all-or-nothing. Preserve occupied positions and history. */
export function addPersonalStations(map,choices,currentChoices){
  if(!validatePersonalGymMap(map)||!Array.isArray(choices)||!choices.length||map.stations.length+choices.length>PERSONAL_GYM_LIMIT)return null
  const live=currentChoices===undefined?null:Array.isArray(currentChoices)?new Map(currentChoices.map(c=>[c.key,c])):null
  if(currentChoices!==undefined&&!live)return null
  let next=map
  for(const entry of choices){
    if(!entry||typeof entry!=='object')return null
    const opened=entry.candidate
    const candidate=live?live.get(opened?.key):opened
    // A selection can outlive a remote history refresh. Revalidate the
    // context, mode and now-used names; never silently pick the new scale.
    if(!candidate || (live && (candidate.movementId!==opened?.movementId ||
       candidate.mode!==opened?.mode || candidate.loadContext!==opened?.loadContext ||
       candidate.needsLabel!==opened?.needsLabel)))return null
    next=addPersonalStation(next,candidate,{label:entry.label,id:entry.id})
    if(!next)return null
  }
  return next
}

/** Only future recording shortcuts change. Old label-based condition keys must
 * remain in old records; a rename never merges with existing known machines. */
export function renamePersonalStation(map,id,label,knownContexts=[]){
  if(!validatePersonalGymMap(map)||!safeName(label))return null
  const tile=map.stations.find(t=>t.id===id)
  if(!tile)return null
  if(tile.label===label)return map
  const loadContext=tile.loadContext.startsWith('machine:')?machineContext(label):tile.loadContext
  if(loadContext!==tile.loadContext&&knownContexts.includes(loadContext))return null
  const next={...map,stations:map.stations.map(t=>t===tile?{...tile,label,loadContext}:t)}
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
