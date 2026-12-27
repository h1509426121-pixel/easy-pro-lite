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
