import {describe,it,expect} from 'vitest'
import {emptyDocument,makeScheme} from '../src/core/schema.js'
import {weekFile,readWeek} from '../src/core/planFile.js'
import {parseUnifiedPlan,applyUnifiedImport,buildTrainingPlanPrompt} from '../src/core/planExchange.js'
import {activeScheme} from '../src/core/plans.js'
import {trainingMovementOptions} from '../src/core/movements.js'
import {weekPlanMenuOptions} from '../src/pages/WeekPlanView.jsx'
const owner='synthetic-owner',other='synthetic-other',today='2026-12-28'
const bench={id:'preset:bench-press',name:'平板杠铃卧推',target:'3 组 × 10 次',targetSets:3,altId:'preset:machine-chest-press',altName:'坐姿器械推胸',pointId:'eq-29',group:'shared'}
const allDays=()=>Object.fromEntries([1,2,3,4,5,6,7].map(i=>[i,{title:i===1?'胸背训练':'自由安排',category:i===1?'胸':'休息',isFreeDay:i!==1,moves:i===1?[bench]:[]}]))
const doc=(days=allDays())=>({...emptyDocument(),profiles:[{id:owner,name:'本人'},{id:other,name:'其他人'}],plans:[makeScheme({profileId:owner,name:'相同名称',days,active:true}),makeScheme({profileId:other,name:'其他人的方案',days:allDays(),active:true})]})
const opts=(document)=>({existingMovements:trainingMovementOptions(document.movements,{document}),document,gymMode:'mapped',weekday:2,scope:'auto'})
const fixture=(document,day,move,x={})=>({profileId:owner,id:'record-'+day,day,movementId:move.id,movementName:move.name,mode:'total',reps:10,weight:30,...x})
describe('unified portable plan',()=>{
 it('exports sparse plan as a complete week and preserves intentional free day + manual title and alternate/equipment metadata',()=>{
  const days=allDays();days[1]={...days[1],manualTitle:'胸背',isFreeDay:true};delete days[3]
  const d=doc(days);const file=JSON.parse(weekFile(d,owner));expect(Object.keys(file.days)).toEqual(['1','2','3','4','5','6','7'])
  expect(file.days[1]).toMatchObject({manualTitle:'胸背',isFreeDay:true,moves:[bench]})
  expect(file.days[3]).toMatchObject({isFreeDay:true,moves:[]})
  expect(readWeek(JSON.stringify(file),d).days[1]).toMatchObject({manualTitle:'胸背',isFreeDay:true,moves:[bench]})
 })
 it('explicit rest week is portable (not an untouched missing plan)',()=>{
  let d=doc(Object.fromEntries([1,2,3,4,5,6,7].map(i=>[i,{title:'自由安排',isFreeDay:true,moves:[]}])));expect(readWeek(weekFile(d,owner),d).days[1].isFreeDay).toBe(true)
 })
 it('strictly rejects file identity mismatch, malformed file, backup and wrong target count',()=>{
  const d=doc();const f=JSON.parse(weekFile(d,owner));f.days[1].moves[0].name='高位下拉'
  expect(parseUnifiedPlan(JSON.stringify(f),opts(d)).error).toMatch(/动作标识与现有动作不符/)
  delete f.days[2];expect(parseUnifiedPlan(JSON.stringify(f),opts(d)).error).toBeTruthy()
  expect(parseUnifiedPlan(JSON.stringify({...f,profiles:[]}),opts(d)).error).toBeTruthy()
  expect(parseUnifiedPlan(JSON.stringify({days:{1:{moves:[{name:'平板杠铃卧推',target:'5 组',targetSets:3}]}}}),opts(d)).error).toMatch(/组数不一致（5 组和 3 组）/)
 })
 it('file text and AI text create one new plan through same rules, retaining old sets/plans/other profile and names',()=>{
  const d=doc();d.sets=[fixture(d,today,bench)]
  const f=JSON.parse(weekFile(d,owner));f.days[1].moves[0].id='custom:external';f.days[1].moves[0].name='独有测试动作';delete f.days[1].moves[0].pointId;delete f.days[1].moves[0].altId;delete f.days[1].moves[0].altName
  const p=parseUnifiedPlan(JSON.stringify(f),opts(d));expect(p.error).toBeUndefined();expect(p.newMoves.map(m=>m.name)).toContain('独有测试动作')
  const result=applyUnifiedImport({document:d,profileId:owner,parsed:p,schemeId:activeScheme(d,owner).id,today})
  expect(result.error).toBeUndefined();expect(result.document.sets).toEqual(d.sets);expect(result.document.profiles).toEqual(d.profiles)
  expect(activeScheme(result.document,owner).name).toBe('相同名称 2')
  expect(activeScheme(result.document,other)).toEqual(activeScheme(d,other))
  expect(activeScheme(result.document,owner).days[1].moves[0].id).toMatch(/^custom:/)
  expect(activeScheme(result.document,owner).days[1].moves[0].id).not.toBe('custom:external')
  const text=JSON.stringify({name:'相同名称',days:{1:{moves:[{name:'平板杠铃卧推',target:'3 组'}]}}})
  const ai=parseUnifiedPlan(text,opts(d));expect(Object.keys(ai.days)).toHaveLength(7)
  const next=applyUnifiedImport({document:d,profileId:owner,parsed:ai,schemeId:activeScheme(d,owner).id,today})
  expect(next.document.sets).toEqual(d.sets);expect(activeScheme(next.document,owner).name).toBe('相同名称 2')
  expect(activeScheme(next.document,owner).days[2].isFreeDay).toBe(true)
 })
 it('single-day import only replaces explicit target and rejects changed owner/day or mismatched scope',()=>{
  const d=doc(),scheme=activeScheme(d,owner);const text=JSON.stringify({weekday:2,moves:[{name:'平板杠铃卧推',target:'4 组'}]})
  const p=parseUnifiedPlan(text,opts(d));expect(p.mode).toBe('day');expect(p.weekday).toBe(2)
  const r=applyUnifiedImport({document:d,profileId:owner,parsed:p,schemeId:scheme.id,expectedDay:scheme.days[2],today})
  expect(r.document.plans.length).toBe(d.plans.length);expect(activeScheme(r.document,owner).days[1]).toEqual(scheme.days[1])
  expect(activeScheme(r.document,owner).days[2].moves[0].targetSets).toBe(4)
  expect(applyUnifiedImport({document:d,profileId:other,parsed:p,schemeId:scheme.id,expectedDay:scheme.days[2],today}).error).toBeTruthy()
  expect(parseUnifiedPlan(text,{...opts(d),scope:'day',weekday:3}).error).toBeTruthy()
 })
 it('copy prompt only summarizes selected profile recent valid sets, no full private records or profile ids',()=>{
  const d=doc();d.sets=[fixture(d,today,bench,{weight:47.5}),fixture(d,'2026-12-27',bench,{weight:987,profileId:other}),fixture(d,'2026-11-01',bench,{weight:888}),fixture(d,today,bench,{weight:777,reps:null})]
  const flat=buildTrainingPlanPrompt({document:d,profileId:owner,scheme:activeScheme(d,owner),gymMode:'mapped',today})
  expect(flat).toContain('47.5');expect(flat).toContain('最近');for(const token of ['987','888','777',owner,other,'record-2026','其他人的方案'])expect(flat).not.toContain(token)
 })
 it('contextual menu has exactly three, five or six ordered actions',()=>{
  const d=doc(),s=activeScheme(d,owner);const rows=(isFirstPlan,schemes)=>weekPlanMenuOptions({isFirstPlan,scheme:s,schemes}).map(x=>x.label)
  expect(rows(true,[s])).toEqual(['新建计划','导入计划','复制给 AI'])
  expect(rows(false,[s])).toEqual(['新建计划','导入计划','复制给 AI','导出计划','重命名'])
  expect(rows(false,[s,{...s,id:'second'}])).toEqual(['新建计划','导入计划','复制给 AI','导出计划','重命名','删除方案'])
 })
})
it('portable custom primary and custom alternate create fresh local ids without losing relationship',()=>{
 const d=doc();const file=JSON.parse(weekFile(d,owner));file.days[1].moves=[{id:'custom:foreign-primary',name:'测试特殊动作甲',target:'3 组 × 10 次',targetSets:3,altId:'custom:foreign-alt',altName:'测试特殊动作乙',group:'solo'}]
 const parsed=parseUnifiedPlan(JSON.stringify(file),opts(d));expect(parsed.error).toBeUndefined();expect(parsed.newMoves.map(m=>m.name).sort()).toEqual(['测试特殊动作乙','测试特殊动作甲'].sort())
 const result=applyUnifiedImport({document:d,profileId:owner,parsed,schemeId:activeScheme(d,owner).id,today})
 const move=activeScheme(result.document,owner).days[1].moves[0]
 expect(move.id).toMatch(/^custom:/);expect(move.altId).toMatch(/^custom:/);expect(move.id).not.toBe('custom:foreign-primary');expect(move.altId).not.toBe('custom:foreign-alt');expect(move.altName).toBe('测试特殊动作乙')
 expect(move.group).toBe('solo')
})
