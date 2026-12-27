import { describe, it, expect, vi, beforeEach } from 'vitest'
import TodayView, { MoveActions, MoveMeta, SetProgress } from '../src/pages/TodayView.jsx'
import { emptyDocument, makeSport } from '../src/core/schema.js'
import { addDays, localDate, weekdayNumber } from '../src/core/date.js'
import { planSlotId } from '../src/core/plans.js'
const env = vi.hoisted(() => ({ slots: [], pos: 0, store: {}, toast: vi.fn(), picker: vi.fn() }))
vi.mock('react', async actual => ({
 ...await actual(), useState: init => {const i=env.pos++; if (!(i in env.slots)) env.slots[i] = typeof init==='function'?init():init; return [env.slots[i], next => {env.slots[i] = typeof next==='function'?next(env.slots[i]):next}]},
 useRef: init => {const i=env.pos++;return env.slots[i]??={current:init}}, useMemo: fn=>fn(), useEffect:()=>{}
}))
vi.mock('../src/hooks/usePicker.js',()=>({usePicker:()=>({open:env.picker})}))
vi.mock('../src/state/StoreContext.jsx',()=>({useStore:()=>env.store}))
vi.mock('../src/components/toast.js',()=>({showToast:env.toast}))
function find(node,pred){if(!node||typeof node!=='object')return null;if(Array.isArray(node))return node.map(x=>find(x,pred)).find(Boolean);return pred(node)?node:find(node.props?.children,pred)}
let day, onOpenSet, sport
function render(props={}){env.pos=0; return TodayView({day,onOpenSet,onOpenSport:vi.fn(),onOpenReplace:vi.fn(),onLocate:vi.fn(),onDay:vi.fn(),...props})}
const deleteSport=()=>find(render(),n=>n.props?.['aria-label']==='删除 快走').props.onClick()
describe('today action safety',()=>{
 beforeEach(()=>{
  day=localDate();env.slots=[]; env.toast.mockClear(); env.picker.mockClear(); onOpenSet=vi.fn()
  sport=makeSport({profileId:'p',day,sportName:'快走',duration:20})
  env.store={document:{...emptyDocument(),profiles:[{id:'p',name:'我'}],sports:[sport]},profile:{id:'p'},device:{},commit:vi.fn(()=>true)}
 })
 it('header date and shift are explicit independent controls; blank header has no long press action',()=>{
  const onDay=vi.fn()
  env.store.updateDevice=vi.fn()
  const header=find(render({onDay}),n=>n.type==='header'&&n.props.className==='card day-head')
  expect(header).toBeTruthy()
  for(const prop of ['onClick','onPointerDown','onTouchStart','onMouseDown']) expect(header.props[prop]).toBeUndefined()
  const date=find(header,n=>n.props?.className==='day-date')
  const shift=find(header,n=>n.props?.['aria-label']==='调休换天')
  expect(date.type).toBe('button'); expect(shift.type).toBe('button')
  date.props.onClick()
  const datePicker=env.picker.mock.calls.at(-1)[0]
  expect(datePicker).toMatchObject({value:day,onPick:onDay})
  datePicker.onPick(addDays(day,-1)); expect(onDay).toHaveBeenCalledWith(addDays(day,-1))
  expect(env.store.updateDevice).not.toHaveBeenCalled()
  shift.props.onClick()
  const shiftPicker=env.picker.mock.calls.at(-1)[0]
  expect(shiftPicker).toMatchObject({title:'调休换天'})
  expect(shiftPicker.options.map(option=>option.value)).toEqual([1,2,3,4,5,6,7])
  shiftPicker.onPick(weekdayNumber(day)===1?2:1)
  expect(env.store.updateDevice).toHaveBeenCalledOnce()
  expect(onDay).toHaveBeenCalledTimes(1)
 })
 it('requires a fresh confirmation after remote change',()=>{
  deleteSport(); env.store.document={...env.store.document,sports:[{...sport,duration:35}]}
  deleteSport();expect(env.store.commit).not.toHaveBeenCalled();expect(env.toast).toHaveBeenCalled()
  deleteSport();deleteSport()
  expect(env.store.commit).toHaveBeenCalledOnce()
  expect(env.store.commit.mock.calls[0][0].sports).toEqual([])
  expect(env.store.commit.mock.calls[0][1]).toEqual({expectedDocument:env.store.document})
 })
 it('accepts a value-equal no-op sync and uses expected document',()=>{
  deleteSport();env.store.document={...env.store.document,sports:[{...sport}]};deleteSport()
  expect(env.store.commit).toHaveBeenCalledWith(expect.anything(),{expectedDocument:env.store.document})
 })
 it('uses past not future equipment in alternative action',()=>{
  env.store.document={...env.store.document,sets:[{id:'old',profileId:'p',day:addDays(day,-1),movementId:'preset:machine-curl',equipmentId:'eq-07'},{id:'future',profileId:'p',day:addDays(day,1),movementId:'preset:machine-curl',equipmentId:'eq-36'}], plans:[{entryType:'planScheme',active:true,profileId:'p',id:'s',days:{[weekdayNumber(day)]:{moves:[{id:'preset:dumbbell-curl',name:'弯举',altId:'preset:machine-curl',altName:'器械弯举',targetSets:3}]}}}]}
  const manage=find(render(), n=>n.props?.children==='管理' || n.props?.['aria-label']==='管理今日动作')
  if(!manage) throw new Error('management entry not found')
  manage.props.onClick()
  const actions=find(render(), n=>n.type===MoveActions)
  expect(actions).toBeTruthy()
  actions.props.onAlt()
  expect(onOpenSet).toHaveBeenCalledWith(expect.objectContaining({equipmentId:'eq-07',day}))
 })
})

describe('generic new training actions',()=>{
 beforeEach(()=>{
   day=localDate(); env.slots=[]; env.picker.mockClear(); onOpenSet=vi.fn()
   const profile={id:'p',name:'访客',gymMode:'generic',planSetupEligible:true}
   env.store={document:{...emptyDocument(),profiles:[profile],plans:[{entryType:'planScheme',source:'blank',active:true,profileId:'p',id:'s',days:{[weekdayNumber(day)]:{moves:[],isFreeDay:true}}}]},profile,device:{},commit:vi.fn((next,opts)=>{if(opts?.expectedDocument&&opts.expectedDocument!==env.store.document)return false;env.store.document=next;env.store.profile=next.profiles.find(p=>p.id===profile.id);return true}),updateDevice:vi.fn(patch=>{env.store.device={...env.store.device,...patch}})}
 })
 it('trial expanded rows keep group numbers across equipment/count types, legacy numbering stays separate',()=>{
   const rows=[
     {id:'one',profileId:'p',day,movementId:'preset:bench-press',mode:'total',equipmentId:'',weight:30,reps:10,createdAt:'2026-12-27T01:00:00Z'},
     {id:'two',profileId:'p',day,movementId:'preset:bench-press',mode:'plates',equipmentId:'',weight:20,reps:10,createdAt:'2026-12-27T01:00:01Z'}
   ]
   env.store.document.sets=rows
   const getSetRows=view=>find(view,n=>typeof n.type==='function'&&n.type.name==='SetRows')
   const legacy=getSetRows(render({showPlanSetup:true}))
   const trial=getSetRows(render({showPlanSetup:true,trialSession:{}}))
   expect(legacy).toBeTruthy();expect(trial).toBeTruthy()
   expect(legacy.props.stage1).toBe(false)
   expect(trial.props.stage1).toBe(true)
   expect(find(legacy.type(legacy.props),n=>n.props?.['aria-label']==='删除第 2 组')).toBeFalsy()
   expect(find(trial.type(trial.props),n=>n.props?.['aria-label']==='删除第 2 组')).toBeTruthy()
 })
 it('explicit new blank user sees plan and direct-training entries; true rest does not',()=>{
   const onChoosePlan=vi.fn()
   const blank=render({showPlanSetup:true,onChoosePlan})
   const choose=find(blank,node=>node.props?.children==='建立训练计划')
   expect(choose).toBeTruthy(); choose.props.onClick(); expect(onChoosePlan).toHaveBeenCalledOnce()
   expect(find(blank,node=>node.props?.children==='开始训练')).toBeTruthy()
   const existing=render({showPlanSetup:false,onChoosePlan})
   expect(find(existing,node=>node.props?.children==='建立训练计划')).toBeFalsy()
   expect(find(existing,node=>node.props?.mood==='rest')).toBeTruthy()
 })
 it('only the existing rest card gets the fixed encouragement with the original 112px mascot',()=>{
   const text='好好休息，也是训练的一部分。'
   const blank=render({showPlanSetup:true})
   expect(find(blank,n=>n.props?.children===text)).toBeFalsy()
   const rest=render({showPlanSetup:false})
   const card=find(rest,n=>n.props?.className==='card rest-card')
   expect(card).toBeTruthy()
   expect(find(card,n=>n.props?.mood==='rest').props.size).toBe(112)
   const copy=find(card,n=>n.props?.children===text)
   expect(copy).toBeTruthy()
   expect(copy.props.className).toBe('t-sub')
   const m={id:'preset:bench-press',name:'卧推',targetSets:3}
   env.store.document.plans[0].days[weekdayNumber(day)]={moves:[m],isFreeDay:false}
   expect(find(render(),n=>n.props?.children===text)).toBeFalsy()
 })
 it.each([0,2,3,4])('keeps the same functional plus button for %i out of 3 groups',count=>{
   const m={id:'preset:bench-press',name:'卧推',targetSets:3}
   env.store.document.plans[0].days[weekdayNumber(day)]={moves:[m],isFreeDay:false}
   const slot=planSlotId(env.store.document.plans[0],weekdayNumber(day),m)
   env.store.document.sets=Array.from({length:count},(_,index)=>({id:'set'+index,profileId:'p',day,movementId:m.id,mode:'total',weight:25,reps:10,planSlotId:slot}))
   const node=render()
   expect(find(node,n=>n.type===SetProgress).props).toMatchObject({done:count,target:3})
   const add=find(node,n=>n.props?.['aria-label']==='卧推，记一组')
   expect(add.props.className).toBe('add-set')
   expect(add.props.disabled).not.toBe(true)
   add.props.onClick()
   expect(onOpenSet).toHaveBeenCalledWith(expect.objectContaining({movementId:m.id,day}))
 })
 it('trial recording summary uses compact natural wording without changing older page copy',()=>{
   env.store.document.sets=[
     {id:'complete',profileId:'p',day,movementId:'preset:bench-press',mode:'total',weight:20,reps:10},
     {id:'pending',profileId:'p',day,movementId:'preset:bench-press',mode:'total',weight:null,reps:10}
   ]
   const trial=render({showPlanSetup:true,trialSession:{}})
   const old=render({showPlanSetup:true})
   expect(find(trial,n=>n.props?.className==='day-count-unit').props.children).toEqual([' 组',''])
   expect(find(old,n=>n.props?.className==='day-count-unit').props.children).toEqual([' 组','完成'])
   expect(find(trial,n=>n.props?.className?.includes('today-pending')).props.children).toBe('补齐 1 组')
   expect(find(old,n=>n.props?.className?.includes('today-pending')).props.children.props.children).toEqual([1,' 组待补 · 补记'])
 })
 it('keeps free training after a pending group; edits the same saved row, never falsely shows rest or empty management',()=>{
   const blank=render({showPlanSetup:true})
   const start=find(blank,n=>n.props?.children==='开始训练')
   expect(start.props.className).toContain('btn-primary')
   start.props.onClick()
   expect(env.picker.mock.calls.at(-1)[0].title).toBe('选择动作')
   const row={id:'p1',profileId:'p',day,movementId:'preset:bench-press',mode:'total',weight:null,reps:12}
   env.store.document.sets=[row]
   const view=render({showPlanSetup:true})
   expect(find(view,n=>n.props?.children==='自由训练')).toBeTruthy()
   expect(find(view,n=>n.props?.mood==='rest')).toBeFalsy()
   expect(find(view,n=>n.props?.children==='管理')).toBeFalsy()
   const progress=find(view,n=>n.type===SetProgress)
   expect(progress.props).toMatchObject({done:0,pending:1})
   find(view,n=>n.props?.className?.includes('today-pending')).props.onClick()
   expect(onOpenSet).toHaveBeenCalledWith({editId:'p1'})
   env.store.document.sets=[{...row,weight:0}]
   const done=render({showPlanSetup:true})
   expect(find(done,n=>n.type===SetProgress).props).toMatchObject({done:1,pending:0})
   expect(find(done,n=>n.props?.mood==='rest')).toBeFalsy()
 })
 it('any generic planned movement can be substituted without changing plan; adding a group explicitly pins original slot',()=>{
   const m={id:'preset:bench-press',name:'卧推',targetSets:3}
   env.store.document.plans[0].days[weekdayNumber(day)]={moves:[m],isFreeDay:false}
   env.store.document.sets=[{id:'old',profileId:'p',day,movementId:m.id,mode:'total',weight:95,reps:8}]
   let node=render()
   find(node,n=>n.props?.children==='管理').props.onClick()
   node=render()
   const actions=find(node,n=>n.type===MoveActions)
   actions.props.onReplace()
   const opts=env.picker.mock.calls.at(-1)[0]
   expect(opts.options.some(o=>o.value==='preset:dumbbell-romanian-deadlift')).toBe(true)
   opts.onPick('preset:dumbbell-romanian-deadlift')
   const slot=planSlotId(env.store.document.plans[0],weekdayNumber(day),m)
   expect(onOpenSet).toHaveBeenCalledWith(expect.objectContaining({movementId:'preset:dumbbell-romanian-deadlift',planSlotId:slot,day}))
   node=render()
   // 替换后的动作行不能把原动作重量伪装成当前替代动作的上一组。
   expect(find(node,n=>n.type===MoveMeta).props.text).not.toMatch(/95/)
   const add=find(node,n=>n.props?.['aria-label']?.endsWith('，记一组'))
   add.props.onClick()
   expect(onOpenSet).toHaveBeenLastCalledWith(expect.objectContaining({movementId:'preset:dumbbell-romanian-deadlift',planSlotId:slot}))
   expect(env.store.document.plans[0].days[weekdayNumber(day)].moves).toEqual([m])
 })
 it('保留已跳过计划动作的实际组，未填重量可继续回填',()=>{
   const m={id:'preset:bench-press',name:'卧推',targetSets:3}
   env.store.document.plans[0].days[weekdayNumber(day)]={moves:[m],isFreeDay:false}
   const set={id:'x',profileId:'p',day,movementId:m.id,mode:'total',weight:null,reps:10}
   env.store.document.sets=[set]
   env.store.device.skipped={p:{[day]:{[m.id]:true}}}
   const node=render()
   const details=find(node,n=>Array.isArray(n.props?.rows)&&n.props.rows.some(r=>r.id==='x'))
   expect(details).toBeTruthy()
   expect(details.props.onEdit).toBeTypeOf('function')
 })
 it('map opt-in is a display setting: generic planned plus still carries the slot; explicit free picker never does',()=>{
   const m={id:'preset:bench-press',name:'卧推',pointId:'eq-29',targetSets:3}
   env.store.document.plans[0].days[weekdayNumber(day)]={moves:[m],isFreeDay:false}
   env.store.device.gymModeByProfile={p:'mapped'}
   const onLocate=vi.fn()
   const node=render({onLocate})
   const add=find(node,n=>n.props?.['aria-label']==='卧推，记一组')
   add.props.onClick()
   const slot=planSlotId(env.store.document.plans[0],weekdayNumber(day),m)
   expect(onOpenSet).toHaveBeenLastCalledWith(expect.objectContaining({movementId:m.id,day,planSlotId:slot}))
   const locate=find(node,n=>n.props?.['aria-label']==='定位 卧推')
   expect(locate).toBeTruthy(); locate.props.onClick()
   expect(onLocate).toHaveBeenCalledWith('eq-29',m.id,{planSlotId:slot})
   find(node,n=>n.props?.['aria-label']==='选择自由加练动作').props.onClick()
   env.picker.mock.calls.at(-1)[0].onPick(m.id)
   expect(onOpenSet.mock.calls.at(-1)[0]).not.toHaveProperty('planSlotId')
 })

 it('generic mapped free group uses its own last equipment, not the matching plan substitution, and expands independently',()=>{
   const m={id:'preset:machine-curl',name:'器械弯举',pointId:'eq-07',targetSets:3}
   const scheme=env.store.document.plans[0]
   scheme.days[weekdayNumber(day)]={moves:[m],isFreeDay:false}
   const slot=planSlotId(scheme,weekdayNumber(day),m)
   env.store.document.sets=[
     {id:'planned',profileId:'p',day,movementId:m.id,equipmentId:'eq-36',mode:'total',weight:20,reps:8,planSlotId:slot},
     {id:'freed',profileId:'p',day,movementId:m.id,equipmentId:'eq-07',mode:'total',weight:18,reps:8,planSlotId:null},
   ]
   env.store.device.gymModeByProfile={p:'mapped'}
   env.store.device.subs={p:{[day]:{[m.id]:'eq-36'}}}
   const free=node=>find(node,n=>n.props?.['aria-label']==='今日自由加练')
   const planDetail=node=>find(node,n=>n.props?.className==='move-detail')
   let node=render()
   const add=find(free(node),n=>n.props?.['aria-label']?.endsWith('，记一组'))
   add.props.onClick()
   expect(onOpenSet).toHaveBeenCalledWith({movementId:m.id,equipmentId:'eq-07',day})
   planDetail(node).props.onClick()
   node=render()
   expect(planDetail(node).props['aria-expanded']).toBe(true)
   expect(planDetail(free(node)).props['aria-expanded']).toBe(false)
   const actions=find(free(node),n=>n.type===MoveActions)
   expect(actions.props.substituted).toBe(false)
   actions.props.onReset()
   expect(env.store.updateDevice).not.toHaveBeenCalled()
 })

 it('a stale free custom action picker cannot overwrite a newer record or day decision',()=>{
   const current=env.store.document
   const node=render()
   find(node,n=>n.props?.['aria-label']==='选择自由加练动作').props.onClick()
   const picker=env.picker.mock.calls.at(-1)[0]
   const newer={...current,sets:[{id:'received',profileId:'p',day,movementId:'preset:machine-curl',reps:8,mode:'total',weight:15}]}
   env.store.document=newer
   env.store.touch=vi.fn()
   picker.onCreate('自定义动作-测试')
   expect(env.store.document).toBe(newer)
   expect(env.store.document.sets[0].id).toBe('received')
   expect(onOpenSet).not.toHaveBeenCalled()
 })

})
