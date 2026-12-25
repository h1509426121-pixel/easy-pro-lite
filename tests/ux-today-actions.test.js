import { describe, it, expect, vi, beforeEach } from 'vitest'
import TodayView, { MoveActions } from '../src/pages/TodayView.jsx'
import { emptyDocument, makeSport } from '../src/core/schema.js'
import { addDays, localDate, weekdayNumber } from '../src/core/date.js'
const env = vi.hoisted(() => ({ slots: [], pos: 0, store: {}, toast: vi.fn() }))
vi.mock('react', async actual => ({
 ...await actual(), useState: init => {const i=env.pos++; if (!(i in env.slots)) env.slots[i] = typeof init==='function'?init():init; return [env.slots[i], next => {env.slots[i] = typeof next==='function'?next(env.slots[i]):next}]},
 useRef: init => {const i=env.pos++;return env.slots[i]??={current:init}}, useMemo: fn=>fn(), useEffect:()=>{}
}))
vi.mock('../src/hooks/usePicker.js',()=>({usePicker:()=>({})}))
vi.mock('../src/state/StoreContext.jsx',()=>({useStore:()=>env.store}))
vi.mock('../src/components/toast.js',()=>({showToast:env.toast}))
function find(node,pred){if(!node||typeof node!=='object')return null;if(Array.isArray(node))return node.map(x=>find(x,pred)).find(Boolean);return pred(node)?node:find(node.props?.children,pred)}
let day, onOpenSet, sport
function render(){env.pos=0; return TodayView({day,onOpenSet,onOpenSport:vi.fn(),onOpenReplace:vi.fn(),onLocate:vi.fn(),onDay:vi.fn()})}
const deleteSport=()=>find(render(),n=>n.props?.['aria-label']==='删除 快走').props.onClick()
describe('today action safety',()=>{
 beforeEach(()=>{
  day=localDate();env.slots=[]; env.toast.mockClear(); onOpenSet=vi.fn()
  sport=makeSport({profileId:'p',day,sportName:'快走',duration:20})
  env.store={document:{...emptyDocument(),profiles:[{id:'p',name:'我'}],sports:[sport]},profile:{id:'p'},device:{},commit:vi.fn(()=>true)}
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
