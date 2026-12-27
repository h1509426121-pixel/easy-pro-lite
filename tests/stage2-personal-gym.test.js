import { describe, it, expect } from 'vitest'
import { emptyDocument, parseBackup, validateDocument } from '../src/core/schema.js'
import { validatePersonalGymMap, personalGymCandidates, addPersonalStation, movePersonalStation, removePersonalStation, personalStationContext, updatePersonalGymMap } from '../src/core/personalGymMap.js'

const day='2026-12-27'
const profile={id:'p',name:'甲',gymMode:'generic'}
const row=(id, movementId, mode='total', loadContext='', extra={})=>({id,profileId:'p',day,movementId,mode,weight:20,reps:10,loadContext,...extra})
const machine='preset:machine-shoulder-press'
const sets=[row('unlabeled',machine),row('real',machine,'plates','machine:黄机'),row('other-mode',machine,'total','machine:黄机'),row('other-machine',machine,'total','machine:蓝机'),row('other-user',machine,'total','machine:私密',{profileId:'q'}),row('old-map',machine,'plates','',{equipmentId:'eq-11'}),row('body','preset:pull-up','body'),row('future',machine,'total','machine:未来',{day:'2026-12-28'})]
const fixture={...emptyDocument(),profiles:[profile,{id:'q',name:'乙',gymMode:'generic'}],sets}
const empty={version:1,stations:[]}
const getCandidate=(ctx)=>personalGymCandidates(fixture, 'p', day).find(c=>c.loadContext===ctx)
const add=(map, candidate, label, id='gym-station:1')=>addPersonalStation(map,candidate,{label,id})

describe('personal map remains optional and independent of training conditions',()=>{
 it('only lists actual own recorded movements, not a shared gym or another user',()=>{
   const candidates=personalGymCandidates(fixture,'p',day)
   expect(candidates.map(x=>x.loadContext).sort()).toEqual(['','', 'machine:蓝机','machine:黄机'])
   expect(candidates.find(x=>x.loadContext==='machine:黄机').mode).toBe('total')
   expect(candidates.some(c=>c.label==='私密'||c.label==='未来')).toBe(false)
   expect(personalGymCandidates({...fixture,profiles:[{...profile,gymMode:'mapped'}]},'p',day)).toEqual([])
   expect(personalGymCandidates({...fixture,sets:[]},'p',day)).toEqual([])
 })
 it('reuses known machine context; a new explicit label never retroactively changes unknown historical records',()=>{
   const snapshot=JSON.stringify(fixture)
   const known=add(empty,getCandidate('machine:黄机'),'','gym-station:known')
   expect(known.stations[0]).toMatchObject({movementId:machine,loadContext:'machine:黄机',label:'黄机',mode:'total',x:0,y:0})
   const unknown=personalGymCandidates(fixture,'p',day).find(c=>c.movementId===machine && !c.loadContext)
   expect(addPersonalStation(known,unknown,{label:'黄机',id:'gym-station:duplicate'})).toBeNull()
   expect(addPersonalStation(known,unknown,{label:'',id:'gym-station:bad'})).toBeNull()
   const next=add(known,unknown,'新器械','gym-station:new')
   expect(next.stations[1].loadContext).toBe('machine:新器械')
   expect(JSON.stringify(fixture)).toBe(snapshot)
   const withMap=updatePersonalGymMap(fixture,'p',next)
   const start=personalStationContext(withMap,'p',next.stations[0],day)
   expect(start).toEqual({movementId:machine,day,loadContext:'machine:黄机',initialMode:'total',personalGym:true})
   expect(personalStationContext(withMap,'q',next.stations[0],day)).toBeNull()
 })
 it('map positioning and removal change only the owned profile map; no exercise/plan history is deleted',()=>{
   const a=add(empty,getCandidate('machine:黄机'),'','gym-station:a')
   const b=add(a,getCandidate('machine:蓝机'),'','gym-station:b')
   const swapped=movePersonalStation(b,'gym-station:a',1,0)
   expect(swapped.stations.map(s=>[s.id,s.x,s.y])).toEqual([['gym-station:a',1,0],['gym-station:b',0,0]])
   const moved=movePersonalStation(swapped,'gym-station:a',2,2)
   expect(moved.stations[0]).toMatchObject({x:2,y:2})
   expect(movePersonalStation(moved,'gym-station:a',3,3)).toBeNull()
   const removed=removePersonalStation(moved,'gym-station:b')
   const doc=updatePersonalGymMap(fixture,'p',removed)
   expect(doc.profiles[0].gymMap).toEqual(removed)
   expect(doc.profiles[1]).toBe(fixture.profiles[1])
   expect(doc.sets).toBe(fixture.sets)
   expect(doc.plans).toBe(fixture.plans)
   expect(updatePersonalGymMap(fixture,'unknown',removed)).toBeNull()
 })
 it('backup roundtrip keeps map and rejects corrupt cross-owner/bounds/duplicate payloads',()=>{
   const a=add(empty,getCandidate('machine:黄机'),'','gym-station:a')
   const doc=updatePersonalGymMap(fixture,'p',a)
   expect(validatePersonalGymMap(a)).toBe(true)
   expect(parseBackup(JSON.stringify(doc)).profiles[0].gymMap).toEqual(a)
   const station=a.stations[0]
   for(const map of [
     {...a,profileId:'q'}, {...a,stations:[{...station,profileId:'q'}]},
     {...a,stations:[{...station,x:3}]}, {...a,stations:[{...station,y:16}]},
     {...a,stations:[{...station,loadContext:'machine:别的器械'}]},
     {...a,stations:[{...station,mode:'invalid'}]},
     {...a,stations:[station,{...station,id:'gym-station:b'}]},
     {...a,stations:[{...station,label:'x'.repeat(41)}]}
   ]){
     expect(validatePersonalGymMap(map),JSON.stringify(map)).toBe(false)
     expect(validateDocument({...doc,profiles:[{...profile,gymMap:map}]})).toBeTruthy()
   }
   expect(validateDocument({...doc,profiles:[{...profile,gymMode:'mapped',gymMap:a}]})).toBeTruthy()
 })
})

it('a hand-entered station is offered by its exact name before the first set, never by changing the old rows',async()=>{
  const {personalMachineChoices}=await import('../src/core/personalGymMap.js')
  const unknown={...row('historic',machine,'plates'),note:'回忆 20kg'}
  const doc={...fixture,sets:[unknown,...fixture.sets.filter(r=>r.profileId==='q')]}
  const c=personalGymCandidates(doc,'p',day)[0]
  expect(c.reference).toMatchObject({weight:20,reps:10,uncertain:true})
  const map=add(empty,c,'新器械','gym-station:untrained')
  const snapshot=JSON.stringify(doc.sets)
  const withMap=updatePersonalGymMap(doc,'p',map)
  expect(personalMachineChoices(withMap,'p',machine,day)).toEqual([{value:'machine:新器械',label:'新器械',mode:'plates'}])
  expect(personalMachineChoices(withMap,'q',machine,day).map(c=>c.value)).not.toContain('machine:新器械')
  expect(personalMachineChoices(withMap,'p','preset:machine-chest-press',day)).toEqual([])
  expect(JSON.stringify(withMap.sets)).toBe(snapshot)
  expect(personalStationContext(withMap,'p',map.stations[0],day).initialMode).toBe('plates')
})

it('offers common searchable training shortcuts before the first workout, with no inherited machine or set identities',async()=>{
 const {personalGymAddChoices}=await import('../src/core/personalGymMap.js')
 const doc={...fixture,sets:[]}
 const choices=personalGymAddChoices(doc,'p',day)
 expect(choices.length).toBeGreaterThan(20)
 expect(choices[0]).toMatchObject({movementId:'preset:bench-press',name:'平板杠铃卧推',label:'卧推架'})
 expect(choices.find(c=>c.movementId===machine)).toMatchObject({mode:'total',loadContext:'',needsLabel:true})
 expect(choices.find(c=>c.movementId==='preset:plank')).toMatchObject({mode:'body',loadContext:''})
 expect(choices.find(c=>c.movementId==='preset:dumbbell-curl')).toMatchObject({mode:'dumbbell',loadContext:'standard-free-weight'})
 expect(choices.every(c=>!c.recent&&!c.reference&&!c.loadContext.startsWith('machine:'))).toBe(true)
 const recent=personalGymAddChoices(fixture,'p',day)
 expect(recent[0].recent).toBe(true)
 expect(recent.some(c=>c.label==='私密'||c.label==='未来')).toBe(false)
})

it('adds multiple explicit choices to available slots atomically without altering histories or filling ambiguous previous loads',async()=>{
 const {personalGymAddChoices,addPersonalStations}=await import('../src/core/personalGymMap.js')
 const candidates=personalGymAddChoices({...fixture,sets:[]},'p',day)
 const bench=candidates.find(c=>c.movementId==='preset:bench-press')
 const fixed=candidates.find(c=>c.movementId===machine)
 const body=candidates.find(c=>c.movementId==='preset:plank')
 const original=add(empty,getCandidate('machine:黄机'),'','gym-station:existing')
 const moved=movePersonalStation(original,'gym-station:existing',2,2)
 const next=addPersonalStations(moved,[{candidate:bench,label:'卧推架A',id:'gym-station:bench'},{candidate:fixed,label:'器械A',id:'gym-station:fixed'},{candidate:body,label:'垫子',id:'gym-station:body'}])
 expect(next.stations).toEqual([moved.stations[0],
  expect.objectContaining({id:'gym-station:bench',label:'卧推架A',x:0,y:0,loadContext:'standard-free-weight'}),
  expect.objectContaining({id:'gym-station:fixed',label:'器械A',x:1,y:0,loadContext:'machine:器械A'}),
  expect.objectContaining({id:'gym-station:body',label:'垫子',x:2,y:0,loadContext:''})])
 expect(addPersonalStations(moved,[{candidate:bench,label:'架子',id:'gym-station:bench'},{candidate:fixed,label:'黄机',id:'gym-station:fixed'}])).toBeNull()
 expect(moved.stations.length).toBe(1)
 expect(updatePersonalGymMap(fixture,'p',next).sets).toBe(fixture.sets)
})

it('renames a station without changing position or any saved set; rejects reused machine identity',async()=>{
 const {renamePersonalStation}=await import('../src/core/personalGymMap.js')
 const station=add(empty,getCandidate('machine:黄机'),'','gym-station:existing')
 const original=updatePersonalGymMap(fixture,'p',station)
 const moved=movePersonalStation(station,'gym-station:existing',1,3)
 expect(renamePersonalStation(moved,'gym-station:existing','蓝机',['machine:蓝机'])).toBeNull()
 const renamed=renamePersonalStation(moved,'gym-station:existing','靠窗的推肩机',['machine:黄机','machine:蓝机'])
 expect(renamed.stations[0]).toMatchObject({id:'gym-station:existing',label:'靠窗的推肩机',loadContext:'machine:靠窗的推肩机',x:1,y:3})
 expect(station.stations[0].loadContext).toBe('machine:黄机')
 const doc=updatePersonalGymMap(original,'p',renamed)
 expect(doc.sets).toBe(original.sets)
 expect(parseBackup(JSON.stringify(doc)).profiles[0].gymMap).toEqual(renamed)
 expect(personalStationContext(doc,'p',renamed.stations[0],day).loadContext).toBe('machine:靠窗的推肩机')
})

it('allows another separately named fixed machine, but never duplicates a free-weight condition',async()=>{
 const {personalGymAddChoices,addPersonalStations}=await import('../src/core/personalGymMap.js')
 const doc={...fixture,sets:[]}
 const firstCandidates=personalGymAddChoices(doc,'p',day)
 const fixed=firstCandidates.find(c=>c.movementId===machine)
 const bench=firstCandidates.find(c=>c.movementId==='preset:bench-press')
 const map=addPersonalStations(empty,[{candidate:fixed,label:fixed.label,id:'gym-station:one'},{candidate:bench,label:bench.label,id:'gym-station:bench'}])
 const secondCandidates=personalGymAddChoices(updatePersonalGymMap(doc,'p',map),'p',day)
 const second=secondCandidates.find(c=>c.movementId===machine)
 expect(second.label).not.toBe(fixed.label)
 expect(second.usedContexts).toContain(map.stations[0].loadContext)
 expect(secondCandidates.some(c=>c.movementId===bench.movementId&&c.loadContext===bench.loadContext)).toBe(false)
 expect(addPersonalStation(map,second,{label:fixed.label})).toBeNull()
 const newMap=addPersonalStation(map,second,{label:second.label})
 expect(newMap.stations).toHaveLength(3)
 expect(newMap.stations[2].loadContext).not.toBe(newMap.stations[0].loadContext)
})

it('offers a different new fixed machine without forcing the user to add a previously used machine first',async()=>{
 const {personalGymAddChoices,addPersonalStations}=await import('../src/core/personalGymMap.js')
 const doc={...fixture,sets:[row('prior-only',machine,'total','machine:老健身房推肩机')]}
 const choices=personalGymAddChoices(doc,'p',day)
 const known=choices.find(c=>c.movementId===machine&&c.loadContext==='machine:老健身房推肩机')
 const ordinary=choices.find(c=>c.movementId===machine&&c.needsLabel)
 expect(known).toBeTruthy()
 expect(ordinary).toMatchObject({loadContext:'',usedContexts:['machine:老健身房推肩机']})
 const map=addPersonalStations(empty,[{candidate:ordinary,label:'新健身房推肩机'}],choices)
 expect(map.stations).toHaveLength(1)
 expect(map.stations[0].loadContext).toBe('machine:新健身房推肩机')
 expect(doc.sets[0].loadContext).toBe('machine:老健身房推肩机')
})

it('rechecks pending multi-select against fresh machine identities after history is synced while the panel is open',async()=>{
 const {personalGymAddChoices,addPersonalStations}=await import('../src/core/personalGymMap.js')
 const opened={...fixture,sets:[]}
 const stale=personalGymAddChoices(opened,'p',day).find(c=>c.movementId===machine)
 const synced={...opened,sets:[row('newly-synced',machine,'total','machine:新到的旧器械')]}
 const current=personalGymAddChoices(synced,'p',day)
 const chosen=[{candidate:stale,label:'新到的旧器械',id:'gym-station:pending'}]
 expect(addPersonalStations(empty,chosen,current)).toBeNull()
 expect(empty.stations).toHaveLength(0)
 expect(synced.sets[0].loadContext).toBe('machine:新到的旧器械')
 const safe=addPersonalStations(empty,[{...chosen[0],label:'另一台新器械'}],current)
 expect(safe.stations[0].loadContext).toBe('machine:另一台新器械')
})
