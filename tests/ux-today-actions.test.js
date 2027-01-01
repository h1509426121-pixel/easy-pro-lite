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
  // Only a scheduled plan has days to swap.
  env.store.document.plans=[{id:'s',entryType:'planScheme',active:true,profileId:'p',days:{[weekdayNumber(day)]:{isFreeDay:true,moves:[]}}}]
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
  expect(shiftPicker).toMatchObject({title:'今天练哪天的计划？'})
  expect(shiftPicker.options.map(option=>option.label)).toEqual(['周一','周二','周三','周四','周五','周六','周日'])
  expect(shiftPicker.options.every(option=>typeof option.sub==='string' && option.sub && option.inline)).toBe(true)
  expect(shiftPicker.options.find(option=>option.value===weekdayNumber(day)).badge).toBe('今天')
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
 it('numbers visible sets by the same equipment/load series, regardless of session actions',()=>{
   env.store.document.sets=[
     {id:'one',profileId:'p',day,movementId:'preset:bench-press',mode:'total',equipmentId:'',weight:30,reps:10,createdAt:'2026-12-27T01:00:00Z'},
     {id:'two',profileId:'p',day,movementId:'preset:bench-press',mode:'plates',equipmentId:'',weight:20,reps:10,createdAt:'2026-12-27T01:00:01Z'},
     {id:'three',profileId:'p',day,movementId:'preset:bench-press',mode:'total',equipmentId:'',weight:30,reps:9,createdAt:'2026-12-27T01:00:03Z'}
   ]
   for(const trialSession of [null,{}]){
     const details=find(render({showPlanSetup:true,trialSession}),n=>n.type?.name==='SetRows')
     expect(details.type(details.props).props.children.map(x=>find(x,n=>n.props?.['aria-label']?.startsWith('删除第')).props['aria-label']))
       .toEqual(['删除第 1 组','删除第 1 组','删除第 2 组'])
   }
 })
 it.each([['existing',false,null],['guest',true,{}],['returning',true,null]])(
   'same no-map, no-plan Today for %s: one action picker, no registration, recommended list or setup step',
   (_,isNew,trialSession)=>{
     if(!isNew){delete env.store.profile.gymMode;delete env.store.profile.planSetupEligible}
     env.store.device.gymModeByProfile={p:'generic'}
     env.store.document.plans=[]
     const blank=render({showPlanSetup:isNew,trialSession})
     expect(find(blank,n=>n.props?.children==='自由训练')).toBeTruthy()
     expect(find(blank,n=>n.props?.mood==='rest')).toBeFalsy()
     expect(find(blank,n=>n.props?.className==='trial-start-row'||n.props?.children==='建立训练计划')).toBeFalsy()
     const add=find(blank,n=>n.props?.['aria-label']==='添加动作')
     expect(add).toBeTruthy()
     add.props.onClick()
     expect(env.picker.mock.calls.at(-1)[0]).toMatchObject({title:'选择动作',movementList:true})
     env.picker.mock.calls.at(-1)[0].onPick('preset:bench-press')
     expect(onOpenSet).toHaveBeenCalledWith(expect.objectContaining({movementId:'preset:bench-press',equipmentId:'',day}))
     expect(find(blank,n=>n.props?.['aria-label']==='记其他运动')).toBeTruthy()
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
 it('unmapped empty plan row opens recording directly; recorded row still expands details',()=>{
   const m={id:'preset:bench-press',name:'卧推',targetSets:3}
   env.store.document.plans[0].days[weekdayNumber(day)]={moves:[m],isFreeDay:false}
   const slot=planSlotId(env.store.document.plans[0],weekdayNumber(day),m)
   const title=()=>find(render(),n=>n.props?.className==='move-main move-main-unified')
   const detail=()=>find(render(),n=>n.props?.className==='move-detail')
   expect(title().props['aria-label']).toBe('卧推，打开记组')
   title().props.onClick()
   expect(onOpenSet).toHaveBeenLastCalledWith({movementId:m.id,equipmentId:'',day,planSlotId:slot})
   expect(title().props['aria-expanded']).toBeUndefined()
   expect(detail().type).toBe('div')
   expect(detail().props.onClick).toBeUndefined()
   title().props.onClick()
   expect(onOpenSet).toHaveBeenCalledTimes(2)
   expect(title().props['aria-expanded']).toBeUndefined()
   env.store.document.sets=[{id:'r',profileId:'p',day,movementId:m.id,mode:'total',weight:30,reps:8,planSlotId:slot,planIntentVersion:1}]
   expect(title().props['aria-label']).toBe('卧推，查看已记录组')
   expect(title().props['aria-expanded']).toBe(false)
   title().props.onClick()
   expect(title().props['aria-expanded']).toBe(true)
   expect(onOpenSet).toHaveBeenCalledTimes(2)
 })
 it('last training actions toggle in both directions; selection starts a new free group but never copies prior records',()=>{
   env.store.document.sets=[
     {id:'prior1',profileId:'p',day:addDays(day,-1),movementId:'preset:bench-press',mode:'total',weight:25,reps:10},
     {id:'prior2',profileId:'p',day:addDays(day,-1),movementId:'preset:dumbbell-curl',mode:'dumbbell',weight:10,reps:8},
     {id:'other',profileId:'other',day:addDays(day,-1),movementId:'preset:lat-pulldown',mode:'total',weight:99,reps:10}
   ]
   const button=()=>find(render({showPlanSetup:true}),n=>n.props?.className?.includes('repeat-training-toggle'))
   expect(button().props['aria-expanded']).toBe(false)
   button().props.onClick()
   expect(button().props['aria-expanded']).toBe(true)
   const list=find(render({showPlanSetup:true}),n=>n.props?.['aria-label']==='上次训练动作')
   expect(list).toBeTruthy()
   const record=find(list,n=>n.type==='button'&&n.props?.children==='记一组')
   record.props.onClick()
   expect(onOpenSet).toHaveBeenLastCalledWith({movementId:'preset:bench-press',equipmentId:'',day,planSlotId:null})
   expect(env.store.commit).not.toHaveBeenCalled()
   button().props.onClick()
   expect(button().props['aria-expanded']).toBe(false)
   expect(find(render({showPlanSetup:true}),n=>n.props?.['aria-label']==='上次训练动作')).toBeFalsy()
   expect(env.store.document.sets).toHaveLength(3)
 })
 it('explicit empty non-rest plan retains a free-training entry and never draws rest or completion',()=>{
   env.store.document.plans[0].days[weekdayNumber(day)]={moves:[],isFreeDay:false}
   const node=render({showPlanSetup:false})
   expect(find(node,n=>n.props?.children==='自由训练')).toBeTruthy()
   expect(find(node,n=>n.props?.['aria-label']==='添加动作')).toBeTruthy()
   expect(find(node,n=>n.props?.mood==='rest'||n.props?.mood==='completed')).toBeFalsy()
   expect(find(node,n=>n.props?.role==='progressbar')).toBeFalsy()
 })
 it('uses the same complete count without a debt label or button',()=>{
   env.store.document.sets=[
     {id:'complete',profileId:'p',day,movementId:'preset:bench-press',mode:'total',weight:20,reps:10},
     {id:'pending',profileId:'p',day,movementId:'preset:bench-press',mode:'total',weight:null,reps:10}
   ]
   for(const trialSession of [null,{}]){
     const view=render({showPlanSetup:true,trialSession})
     expect(find(view,n=>n.props?.className==='day-count-unit').props.children).toBe(' 组')
     expect(find(view,n=>n.props?.className?.includes('today-pending'))).toBeFalsy()
   }
 })
 it('keeps free training after a pending group; edits the same saved row, never falsely shows rest or empty management',()=>{
   const blank=render({showPlanSetup:true})
   const start=find(blank,n=>n.props?.['aria-label']==='添加动作')
   expect(start.type).toBe('button')
   start.props.onClick()
   expect(env.picker.mock.calls.at(-1)[0].title).toBe('选择动作')
   const row={id:'p1',profileId:'p',day,movementId:'preset:bench-press',mode:'total',weight:null,reps:12}
   env.store.document.sets=[row]
   const view=render({showPlanSetup:true})
   expect(find(view,n=>n.props?.children==='自由训练')).toBeTruthy()
   expect(find(view,n=>n.props?.mood==='rest')).toBeFalsy()
   expect(find(view,n=>n.props?.children==='管理')).toBeFalsy()
   const progress=find(view,n=>n.type===SetProgress)
   expect(progress.props).toMatchObject({done:0})
   expect(find(view,n=>n.props?.className?.includes('today-pending'))).toBeFalsy()
   const details=find(view,n=>Array.isArray(n.props?.rows)&&n.props.rows.some(r=>r.id==='p1'))
   expect(details.props.rows).toEqual([row])
   details.props.onEdit(row.id)
   expect(onOpenSet).toHaveBeenCalledWith({editId:'p1'})
   env.store.document.sets=[{...row,weight:0}]
   const done=render({showPlanSetup:true})
   expect(find(done,n=>n.type===SetProgress).props).toMatchObject({done:1})
   expect(find(done,n=>n.props?.mood==='rest')).toBeFalsy()
 })
 it('keeps one plus and undo for an active completed free row without a duplicate quick-repeat button',()=>{
   const row={id:'s1',profileId:'p',day,movementId:'preset:machine-curl',equipmentId:'',loadContext:'',mode:'total',perSide:false,weight:20,reps:10,planSlotId:null,createdAt:new Date().toISOString()}
   env.store.document.sets=[row]
   env.store.device.friendTrialSessions={p:{active:{day,ids:[row.id],startedAt:Date.now(),lastActivityAt:Date.now()}}}
   const onUndo=vi.fn()
   const view=render({showPlanSetup:true,trialSession:{undoId:row.id,onUndo,onRepeat:vi.fn()}})
   expect(find(view,n=>n.props?.['aria-label']==='器械弯举，记一组')).toBeTruthy()
   expect(find(view,n=>n.props?.className==='trial-repeat')).toBeFalsy()
   find(view,n=>n.type==='button'&&n.props?.children==='撤销').props.onClick()
   expect(onUndo).toHaveBeenCalledOnce()
   expect(env.store.commit).not.toHaveBeenCalled()
 })
 it('passes the active recorded series into plus without offering a map shortcut, and never inherits it from an ended workout',()=>{
   const row={id:'set-1',profileId:'p',day,movementId:'preset:machine-curl',equipmentId:'eq-07',loadContext:'',mode:'total',perSide:false,weight:13,reps:10,planSlotId:null}
   env.store.document.sets=[row]
   const options={showPlanSetup:true,trialSession:{}}
   env.store.device.friendTrialSessions={p:{active:{day,ids:[row.id],startedAt:Date.now()}}}
   let view=render(options)
   expect(find(view,n=>n.props?.['aria-label']?.startsWith('定位 器械弯举'))).toBeFalsy()
   find(view,n=>n.props?.['aria-label']==='器械弯举，记一组').props.onClick()
   expect(onOpenSet).toHaveBeenLastCalledWith(expect.objectContaining({equipmentId:row.equipmentId,mode:row.mode,perSide:false,repeatFromId:row.id}))
   env.store.device.friendTrialSessions={p:{active:{day,ids:[row.id],startedAt:Date.now()-18_000_001,lastActivityAt:Date.now()-14_400_001}}}
   view=render(options)
   find(view,n=>n.props?.['aria-label']==='器械弯举，记一组').props.onClick()
   expect(onOpenSet).toHaveBeenLastCalledWith({movementId:row.movementId,equipmentId:'',day,planSlotId:null})
   env.store.device.friendTrialSessions={}
   view=render(options)
   find(view,n=>n.props?.['aria-label']==='器械弯举，记一组').props.onClick()
   expect(onOpenSet).toHaveBeenLastCalledWith({movementId:row.movementId,equipmentId:'',day,planSlotId:null})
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
   expect(find(node,n=>n.props?.className==='skip-list')).toBeFalsy()
   env.store.updateDevice=vi.fn()
   find(node,n=>n.props?.children==='管理').props.onClick()
   const restore=find(render(),n=>n.props?.['aria-label']==='恢复 卧推')
   expect(restore).toBeTruthy();restore.props.onClick()
   expect(env.store.commit).toHaveBeenCalledOnce()
 })
 it('map opt-in is a display setting: generic planned plus still carries the slot; explicit free picker passes null',()=>{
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
   expect(onOpenSet.mock.calls.at(-1)[0]).toHaveProperty('planSlotId',null)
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
   expect(onOpenSet).toHaveBeenCalledWith({movementId:m.id,equipmentId:'eq-07',day,planSlotId:null})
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
