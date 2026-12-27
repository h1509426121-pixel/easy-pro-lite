import {describe,expect,it} from 'vitest'
import * as eq from '../src/core/equipment.js'
import {personalGymCandidates} from '../src/core/personalGymMap.js'
const legacy={id:'a',name:'A'}
const other={id:'b',name:'B'}
const tile={id:'gym-station:a',movementId:'preset:leg-press',mode:'total',label:'A区腿举',loadContext:'machine:A区腿举',x:0,y:0}
const personal={id:'g',gymMode:'generic',gymMap:{version:1,stations:[tile]}}
describe('a map is an optional shortcut, not a login or a new training profile',()=>{
 it('hides and reopens the original map per legacy person without changing the training document',()=>{
  const doc={profiles:[legacy,other],sets:[{id:'s',equipmentId:'eq-26'}],plans:[{id:'weekly'}]}
  const snapshot=JSON.stringify(doc)
  expect(eq.mapViewFor({},legacy,true)).toBe('built-in')
  const device={...eq.mapVisibilityPatchFor({},legacy,false,true)}
  expect(eq.mapViewFor(device,legacy,true)).toBe('built-in-hidden')
  expect(eq.mapViewFor(device,other,true)).toBe('built-in')
  expect(eq.gymModeFor(device,legacy)).toBe('generic')
  expect(eq.mapViewFor({...device,...eq.mapVisibilityPatchFor(device,legacy,true,true)},legacy,true)).toBe('built-in')
  expect(JSON.stringify(doc)).toBe(snapshot)
 })
 it('never substitutes the official layout for personal maps, respects existing prefs, and restores exact stations',()=>{
  const initial={gymModeByProfile:{g:'generic'},theme:'dark'}
  const data=JSON.stringify(personal)
  expect(eq.mapViewFor(initial,personal,true)).toBe('personal')
  expect(eq.mapViewFor({gymModeByProfile:{g:'mapped'}},personal,true)).toBe('personal')
  const hidden={...initial,...eq.mapVisibilityPatchFor(initial,personal,false,true)}
  expect(eq.mapViewFor(hidden,personal,true)).toBe('personal-hidden')
  expect(eq.mapViewFor(hidden,legacy,true)).toBe('built-in')
  const visible={...hidden,...eq.mapVisibilityPatchFor(hidden,personal,true,true)}
  expect(eq.gymModeFor(visible,personal)).toBe('generic')
  expect(eq.mapViewFor(visible,personal,true)).toBe('personal')
  expect(JSON.stringify(personal)).toBe(data)
  expect(eq.mapViewFor({}, {...personal,gymMap:undefined}, true)).toBe('personal-empty')
  expect(eq.mapViewFor({},personal,false)).toBe('built-in-hidden')
 })
 it('unmarked pre-map load may be shown only as a read-only reference on the naming step, never from a different person, station or future date',()=>{
  const move='preset:leg-press', day='2026-12-27'
  const row=(id,extra={})=>({id,day:'2026-12-25',profileId:'g',movementId:move,mode:'plates',weight:15,reps:8,perSide:true,...extra})
  const doc={profiles:[{id:'g',gymMode:'generic'}],sets:[row('own'),row('other',{profileId:'b',weight:551}),row('different',{loadContext:'machine:别台',weight:552}),row('legacy',{equipmentId:'eq-26',weight:553}),row('future',{day:'2026-12-28',weight:554}),row('pending',{day,weight:null}),row('invalid',{day,loadContext:'machine:',weight:555})]}
  const snapshot=JSON.stringify(doc)
  const choice=personalGymCandidates(doc,'g',day).find(c=>c.needsLabel)
  expect(choice.reference).toMatchObject({day:'2026-12-25',mode:'plates',perSide:true,weight:15,reps:8})
  expect(choice.reference).not.toHaveProperty('note')
  expect(JSON.stringify(doc)).toBe(snapshot)
  const changedMode={...doc,sets:[row('old'),row('new',{day,mode:'total',weight:null})]}
  expect(personalGymCandidates(changedMode,'g',day).find(c=>c.needsLabel)?.reference).toBeUndefined()
 })
})
