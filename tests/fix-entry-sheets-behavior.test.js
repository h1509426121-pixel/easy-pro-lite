import { beforeEach, describe, expect, it, vi } from 'vitest'
import { localDate } from '../src/core/date.js'
import SetSheet from '../src/components/SetSheet.jsx'
import { CheckRow } from '../src/components/InlineControl.jsx'
import SportSheet from '../src/components/SportSheet.jsx'
import BodySheet from '../src/components/BodySheet.jsx'

const env = vi.hoisted(() => ({ slots: [], pos: 0, store: {} }))
vi.mock('react', async actual => ({
  ...await actual(),
  useState: initial => {
    const i = env.pos++
    if (!(i in env.slots)) env.slots[i] = typeof initial === 'function' ? initial() : initial
    return [env.slots[i], v => { env.slots[i] = typeof v === 'function' ? v(env.slots[i]) : v }]
  },
  useRef: initial => { const i = env.pos++; return env.slots[i] ??= { current: initial } },
  useMemo: fn => fn(),
  // These tests directly invoke the form with mocked hooks; run the new
  // idempotent, non-rendering experience effect without a DOM.
  useEffect: fn => { fn() },
}))
vi.mock('../src/hooks/useStepHold.js', () => ({ useStepHold: () => () => ({}), skipClickAfterHold: () => false }))
vi.mock('../src/hooks/usePicker.js', () => ({ usePicker: open => ({ open }) }))
vi.mock('../src/state/StoreContext.jsx', () => ({ useStore: () => env.store }))

const fields = { profileId: 'p', day: '2026-11-10', movementId: 'preset:bench-press', equipmentId: 'eq-29', mode: 'total', perSide: false }
const props = { open: true, onClose: () => {}, onReplace: () => {}, openDate: config => { env.date = config }, openPicker: config => { env.picker = config } }
function render(Component, ctx, extra = {}) {
  env.pos = 0
  let tree = Component({ ...props, ctx, ...extra })
  // The sheets have a thin identity guard around their stateful form.
  if (typeof tree.type === 'function' && !tree.props.children) tree = tree.type(tree.props)
  return tree
}
function find(node, pred) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) return node.map(x => find(x, pred)).find(Boolean)
  return pred(node.props ?? {}) ? node : find(node.props?.children, pred)
}
const save = tree => find(tree, p => p.className?.includes('btn-lg btn-primary'))?.props.onClick()
beforeEach(() => {
  env.slots = []; env.pos = 0
  env.store = { document: { sets: [], sports: [], bodyStats: [], profiles: [{ id: 'p' }], movements: [] },
    profile: { id: 'p' }, device: {}, commit: vi.fn(() => true) }
})

describe('live edit sessions', () => {
  it.each([
    [SetSheet, 'sets', { editId: 'unit' }, { weight: 30, reps: 10, note: 'local' }],
    [SportSheet, 'sports', { id: 'unit' }, { sportName: '快走', duration: 30, note: 'local' }],
    [BodySheet, 'bodyStats', { day: fields.day }, { weight: 70, waist: 80 }],
  ])('does not overwrite or delete a concurrently changed %s row', (Component, field, ctx, data) => {
    const row = { id: 'unit', ...fields, ...data }
    env.store.document[field] = [row]
    render(Component, ctx)
    env.store.document = { ...env.store.document, [field]: [{ ...row, note: 'remote', updatedAt: 'new' }] }
    const tree = render(Component, ctx)
    save(tree)
    find(tree, p => p.className?.includes('btn-danger'))?.props.onClick()
    find(render(Component, ctx), p => p.className?.includes('btn-danger'))?.props.onClick()
    expect(env.store.commit).not.toHaveBeenCalled()
  })
  it('never recreates a remotely deleted body row from the open draft', () => {
    env.store.document.bodyStats = [{ id: 'imported-body', ...fields, weight: 70, waist: 80 }]
    const ctx = { day: fields.day }
    render(BodySheet, ctx)
    env.store.document = { ...env.store.document, bodyStats: [] }
    save(render(BodySheet, ctx))
    expect(env.store.commit).not.toHaveBeenCalled()
  })
  it('updating an imported body row writes exactly one row and guards the document commit', () => {
    const old = { id: 'imported-body', ...fields, weight: 70, waist: 80 }
    env.store.document.bodyStats = [old]
    save(render(BodySheet, { id: old.id, day: old.day }))
    const [next, options] = env.store.commit.mock.calls[0]
    expect(next.bodyStats.map(s => s.id)).toEqual([old.id])
    expect(options.expectedDocument).toBe(env.store.document)
  })
})

describe('set draft target changes', () => {
  const ctx = { day: fields.day, movementId: fields.movementId, equipmentId: fields.equipmentId }
  const pickDate = day => { find(render(SetSheet, ctx), p => p['aria-label'] === '日期').props.onClick(); env.date.onPick(day) }
  const pickMode = mode => { find(render(SetSheet, ctx), p => p['aria-label'] === '计重方式').props.onClick(); env.picker.onPick(mode) }
  const pickSide = (checked, context = ctx) => {
    // The presentational CheckRow is stateless; expand it to exercise the
    // original native checkbox callback, preserving the draft assertions.
    const row = find(render(SetSheet, context), p => p.label === '每侧分别计数' && p.onChange)
    expect(row.type).toBe(CheckRow)
    const input = find(CheckRow(row.props), p => p.type === 'checkbox')
    input.props.onChange({ target: { checked } })
  }
  const metric = label => find(render(SetSheet, ctx), p => p.label === label && p.unit)
  const type = (label, value) => metric(label).props.onChange(value)
  const setHistory = (history) => { env.store.document.sets = history.map((row, i) => ({ ...fields, id: String(i), ...row })) }

  it('does not overwrite explicitly typed numbers or notes when reselecting the same or a different date', () => {
    setHistory([{ day: '2026-11-08', weight: 40, reps: 8 }, { day: '2026-11-10', weight: 55, reps: 6 }])
    type('重量', '17.25'); type('次数', '9')
    find(render(SetSheet, ctx), p => p.placeholder === '可不填').props.onChange({ target: { value: '慢一点' } })
    pickDate(fields.day)
    expect(metric('重量').props.value).toBe('17.25')
    expect(metric('次数').props.value).toBe('9')
    pickDate('2026-11-11')
    expect(metric('重量').props.value).toBe('17.25')
    expect(metric('次数').props.value).toBe('9')
    save(render(SetSheet, ctx))
    expect(env.store.commit).toHaveBeenCalledOnce()
    const saved = env.store.commit.mock.calls[0][0].sets.at(-1)
    expect(saved).toMatchObject({ weight: 17.25, reps: 9, note: '慢一点', day: '2026-11-11' })
  })

  it('preserves a deliberate clear and only re-aligns untouched fields when moving the date', () => {
    setHistory([{ day: '2026-11-08', weight: 40, reps: 8 }, { day: '2026-11-10', weight: 55, reps: 6 }])
    type('重量', '')
    pickDate('2026-11-11')
    expect(metric('重量').props.value).toBe('')
    expect(metric('次数').props.value).toBe(6)
  })

  it('re-aligns untouched values to the changed date', () => {
    setHistory([{ day: '2026-11-08', weight: 40, reps: 8 }, { day: '2026-11-10', weight: 55, reps: 6 }])
    expect(metric('重量').props.value).toBe(40)
    pickDate('2026-11-11')
    expect(metric('重量').props.value).toBe(55)
    expect(metric('次数').props.value).toBe(6)
  })

  it('does not wipe manual fields by reselecting the same mode or counting setting', () => {
    setHistory([{ day: '2026-11-08', weight: 40, reps: 8 }])
    type('重量', '17.25'); type('次数', '9')
    pickMode('total'); pickSide(false)
    expect(metric('重量').props.value).toBe('17.25')
    expect(metric('次数').props.value).toBe('9')
  })

  it('does not silently relabel an explicitly typed weight in another unit', () => {
    setHistory([{ day: '2026-11-08', weight: 40, reps: 8 }, { day: '2026-11-07', mode: 'plates', weight: 20, reps: 5 }])
    type('重量', '17.25'); type('次数', '9')
    pickMode('plates')
    expect(metric('重量').props).toMatchObject({value:'',unit:'kg 每侧'})
    expect(metric('次数').props.value).toBe('9')
    pickMode('total')
    expect(metric('重量').props.value).toBe('')
    expect(metric('次数').props.value).toBe('9')
  })

  it('keeps an explicit weight but does not reinterpret manually typed total reps as per-side reps', () => {
    setHistory([{ day: '2026-11-08', weight: 40, reps: 8 }])
    type('重量', '17.25'); type('次数', '9')
    pickSide(true)
    expect(metric('重量').props.value).toBe('17.25')
    expect(metric('每侧次数').props.value).toBe('')
  })
})

describe('pinned training person and inline write errors',()=>{
  it.each([
    [SetSheet,{profileId:'p',day:fields.day,movementId:fields.movementId,equipmentId:fields.equipmentId}],
    [SportSheet,{profileId:'p',day:fields.day}],
  ])('does not change owner after a remote profile switch: %s', (Component,ctx) => {
    render(Component,ctx)
    env.store.profile={id:'other'}
    env.store.document={...env.store.document,profiles:[{id:'other'}]}
    const tree=render(Component,ctx)
    const button=find(tree,p=>p.className?.includes('btn-lg btn-primary'))
    expect(button.props.disabled).toBe(true)
    expect(find(tree,p=>p.role==='alert')).toBeTruthy()
    button.props.onClick()
    expect(env.store.commit).not.toHaveBeenCalled()
  })
  it('keeps set input and shows storage failure near the save button',()=>{
    const ctx={profileId:'p',day:fields.day,movementId:fields.movementId,equipmentId:fields.equipmentId}
    env.store.document.sets=[{...fields,id:"old",day:"2026-11-08",weight:40,reps:8}]
    let tree=render(SetSheet,ctx)
    find(tree,p=>p.label==="重量" && p.unit).props.onChange("17.25")
    find(render(SetSheet,ctx),p=>p.label==="次数" && p.unit).props.onChange("9")
    // mock only the failing durable commit before rendering its callback.
    env.store.commit=vi.fn((value,options)=>{options.onError?.('本机存储空间不足');return false})
    tree=render(SetSheet,ctx)
    save(tree)
    tree=render(SetSheet,ctx)
    const feedback=find(tree,p=>p.role==='alert')
    expect(feedback?.props.children).toContain('本机存储空间不足')
    expect(env.store.commit).toHaveBeenCalledOnce()
  })
})

describe('complete set save affordance and feedback',()=>{
  const ctx={movementId:fields.movementId,day:fields.day,equipmentId:''}
  const button=tree=>find(tree,p=>p.className?.includes('set-save'))
  const label=tree=>[button(tree).props.children].flat().join('')
  function generic(){
    Object.assign(env.store.profile,{gymMode:'generic'})
    env.store.document.profiles=[env.store.profile]
    env.store.document.plans=[]
  }
  it('rejects incomplete drafts and never emits a growth or haptic event',()=>{
    generic()
    const notify=vi.fn()
    const view=render(SetSheet,ctx,{onTrainingSaved:notify})
    expect(button(view).props.disabled).toBe(true)
    save(view);expect(env.store.commit).not.toHaveBeenCalled()
    find(view,p=>p.label==='次数'&&p.unit).props.onChange('12')
    const entered=render(SetSheet,ctx,{onTrainingSaved:notify})
    expect(button(entered).props.disabled).toBe(true)
    save(entered)
    expect(env.store.commit).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
    find(entered,p=>p.label==='重量'&&p.unit).props.onChange('0')
    save(render(SetSheet,ctx,{onTrainingSaved:notify}))
    expect(env.store.commit).toHaveBeenCalledOnce()
    expect(env.store.commit.mock.calls[0][0].sets.at(-1)).toMatchObject({weight:0,reps:12})
  })
  it('does not save incomplete ambiguous groups; complete group preserves explicit review',()=>{
    generic()
    const notify=vi.fn(), choices=['["old",1,"move-a"]','["old",1,"move-b"]']
    env.store.getCurrentDocument=()=>env.store.document
    env.store.commit=vi.fn(next=>{env.store.document=next;return true})
    const pending=render(SetSheet,{...ctx,planReviewSlots:choices},{onTrainingSaved:notify})
    find(pending,p=>p.label==='次数'&&p.unit).props.onChange('12')
    save(render(SetSheet,{...ctx,planReviewSlots:choices},{onTrainingSaved:notify}))
    expect(env.store.document.sets).toHaveLength(0)
    expect(notify).not.toHaveBeenCalled()
    find(render(SetSheet,{...ctx,planReviewSlots:choices}),p=>p.label==='重量'&&p.unit).props.onChange('10')
    save(render(SetSheet,{...ctx,planReviewSlots:choices},{onTrainingSaved:notify}))
    const row=env.store.document.sets.at(-1)
    expect(row).toMatchObject({planIntentVersion:1,planSlotId:null,weight:10})
    expect(notify.mock.calls[0][2]).toMatchObject({record:row,planReviewSlots:choices})
    expect(row).not.toHaveProperty('planReviewSlots')
  })
  it('the plus form inherits the actual active workout counting mode and values',()=>{
    vi.stubEnv('VITE_EASY_FRIEND_TRIAL_STAGE1','true')
    try {
      generic()
      const today=localDate()
      const movementId='preset:hack-squat'
      const entry={...fields,day:today,movementId,equipmentId:'',id:'first',
        weight:20,reps:10,mode:'plates',planSlotId:null}
      env.store.document.sets=[entry]
      env.store.device.friendTrialSessions={p:{active:{day:today,ids:['first'],startedAt:Date.now()}}}
      const ctx={movementId,day:today,equipmentId:''}
      const view=render(SetSheet,ctx)
      expect(find(view,p=>p.label==='重量'&&p.unit).props).toMatchObject({value:20,unit:'kg 每侧'})
      expect(find(view,p=>p.label==='次数'&&p.unit).props.value).toBe(10)
      // Finishing the workout retires anonymous continuation, even on the same calendar day.
      env.store.device.friendTrialSessions={p:{active:null}}
      env.slots=[]
      expect(find(render(SetSheet,ctx),p=>p.label==='重量'&&p.unit).props.value).toBe('')
    } finally { vi.unstubAllEnvs() }
  })
  it('an explicit gym-map station and mode never use another station load',()=>{
    vi.stubEnv('VITE_EASY_FRIEND_TRIAL_STAGE1','true')
    try {
      generic()
      const today=localDate(),movementId='preset:hack-squat'
      const entry={...fields,day:today,movementId,equipmentId:'',id:'latest',
        weight:20,reps:10,mode:'plates',planSlotId:null,loadContext:'machine:甲'}
      env.store.document.sets=[entry]
      env.store.device.friendTrialSessions={p:{active:{day:today,ids:['latest'],startedAt:Date.now()}}}
      const ctx={movementId,day:today,equipmentId:'',loadContext:'machine:乙',initialMode:'plates'}
      const view=render(SetSheet,ctx)
      expect(find(view,p=>p.label==='重量'&&p.unit).props).toMatchObject({value:'',unit:'kg 每侧'})
      env.slots=[]
      expect(find(render(SetSheet,{...ctx,loadContext:'machine:甲'}),p=>p.label==='重量'&&p.unit).props.value).toBe(20)
    } finally { vi.unstubAllEnvs() }
  })
  it('blocks incomplete save even in the friend trial',()=>{
    vi.stubEnv('VITE_EASY_FRIEND_TRIAL_STAGE1','true')
    try {
      generic()
      const notify=vi.fn()
      const view=render(SetSheet,ctx,{onTrainingSaved:notify})
      find(view,p=>p.label==='次数'&&p.unit).props.onChange('12')
      const entered=render(SetSheet,ctx,{onTrainingSaved:notify})
      expect(button(entered).props.disabled).toBe(true)
      save(entered)
      expect(notify).not.toHaveBeenCalled()
      expect(env.store.commit).not.toHaveBeenCalled()
    } finally { vi.unstubAllEnvs() }
  })
  it.each([false,true])('undo uses the durable stamped record; remote edit=%s', edited=>{
    vi.stubEnv('VITE_EASY_FRIEND_TRIAL_STAGE1','true')
    try {
      generic()
      let durable=env.store.document
      env.store.getCurrentDocument=()=>durable
      env.store.commit=vi.fn(next=>{
        durable={...next,sets:next.sets.map(set=>({...set,updatedAt:'2035-01-01T00:00:00Z'}))}
        return true
      })
      const notify=vi.fn()
      const view=render(SetSheet,ctx,{onTrainingSaved:notify})
      find(view,p=>p.label==='重量'&&p.unit).props.onChange('25')
      find(view,p=>p.label==='次数'&&p.unit).props.onChange('12')
      save(render(SetSheet,ctx,{onTrainingSaved:notify}))
      const {record,undo}=notify.mock.calls[0][2]
      expect(record).toEqual(durable.sets[0])
      expect(record.updatedAt).toBe('2035-01-01T00:00:00Z')
      if (edited) durable={...durable,sets:[{...record,reps:99,updatedAt:'2035-01-01T00:00:01Z'}]}
      expect(undo()).toBe(!edited)
      expect(durable.sets).toHaveLength(edited?1:0)
      expect(env.store.commit).toHaveBeenCalledTimes(edited?1:2)
      if(edited) expect(durable.sets[0].reps).toBe(99)
    } finally { vi.unstubAllEnvs() }
  })
  it('valid zero weight is complete and a complete warmup edit does not become pending',()=>{
    generic()
    const view=render(SetSheet,ctx)
    find(view,p=>p.label==='重量'&&p.unit).props.onChange('0')
    find(view,p=>p.label==='次数'&&p.unit).props.onChange('12')
    expect(label(render(SetSheet,ctx))).toBe('保存')
    env.slots=[]
    env.store.document.sets=[{...fields,equipmentId:'',id:'warm',weight:0,reps:10,setType:'warmup'}]
    const edit={editId:'warm'}
    expect(label(render(SetSheet,edit))).toBe('保存')
    find(render(SetSheet,edit),p=>p.label==='次数'&&p.unit).props.onChange('')
    expect(button(render(SetSheet,edit)).props.disabled).toBe(true)
  })
  it('legacy training also refuses incomplete saves',()=>{
    const view=render(SetSheet,{...ctx,equipmentId:'eq-29'})
    expect(button(view).props.disabled).toBe(true)
    find(view,p=>p.label==='次数'&&p.unit).props.onChange('12')
    const incomplete=render(SetSheet,{...ctx,equipmentId:'eq-29'})
    expect(button(incomplete).props.disabled).toBe(true)
    save(incomplete);expect(env.store.commit).not.toHaveBeenCalled()
  })
})

describe('one set form for both old and new trainees',()=>{
  const movementId='preset:hack-squat'
  const context={day:localDate(),profileId:'p',movementId,equipmentId:''}
  const config=(gymMode,deviceMode)=>{
    env.store.profile={id:'p',...(gymMode ? {gymMode} : {})}
    env.store.document.profiles=[env.store.profile]
    env.store.document.plans=[]
    env.store.device.gymModeByProfile={p:deviceMode}
  }
  const button=tree=>find(tree,p=>p.className?.includes('set-save'))
  const row=(extra={})=>({...fields,...context,mode:'plates',perSide:false,
    id:'source',weight:30,reps:8,planSlotId:null,...extra})
  it.each([
    [undefined,'mapped',{equipmentId:'eq-04'}],
    [undefined,'generic',{}],
    ['generic','generic',{}],
    ['generic','generic',{personalGym:true,initialMode:'plates',loadContext:'machine:二号'}],
  ])('uses identical units, saved form and continuation regardless of profile or map, including explicit tiles %s/%s/%j',(gymMode,deviceMode,extra)=>{
    config(gymMode,deviceMode)
    const ctx={...context,...extra}
    const old=row({equipmentId:ctx.equipmentId,...(ctx.loadContext ? {loadContext:ctx.loadContext} : {})})
    env.store.document.sets=[old]
    env.store.device.friendTrialSessions={p:{active:{day:ctx.day,ids:[old.id],startedAt:Date.now()}}}
    const frozen=JSON.stringify(env.store.document)
    const view=render(SetSheet,ctx,{friendProductRecording:false})
    expect(find(view,p=>p.label==='重量'&&p.unit)?.props).toMatchObject({value:30,unit:'kg 每侧'})
    expect(find(view,p=>p.label==='次数'&&p.unit).props.value).toBe(8)
    expect(find(view,p=>p['aria-label']==='计重方式')).toBeTruthy()
    expect(button(view).props.children).toBe('保存')
    expect(button(view).props['aria-label']).toBe('保存第2组')
    expect(JSON.stringify(env.store.document)).toBe(frozen)
  })
  it('never chooses a named machine from an earlier session without explicit choice',()=>{
    config(undefined,'generic')
    env.store.document.sets=[row({loadContext:'machine:上个场馆'})]
    const view=render(SetSheet,context)
    expect(find(view,p=>p.inputMode==='decimal').props.value).toBe('')
  })
  it('an explicitly selected other station never copies a manually typed weight',()=>{
    config(undefined,'mapped')
    const ctx={...context,movementId:'preset:bench-press',equipmentId:'eq-29'}
    const replace=vi.fn()
    let view=render(SetSheet,ctx,{onReplace:replace})
    find(view,p=>p.inputMode==='decimal').props.onChange('70')
    view=render(SetSheet,ctx,{onReplace:replace})
    find(view,p=>p.className?.includes('set-equipment-change')).props.onClick()
    replace.mock.calls[0][0].onPick('eq-28')
    expect(find(render(SetSheet,ctx),p=>p.inputMode==='decimal').props.value).not.toBe('70')
  })
})

describe('an existing current-session physical station while the map is hidden',()=>{
  const day=localDate(),profileId='p',movementId='preset:bench-press',equipmentId='eq-29'
  it.each([['own',true],['other',false],['ended',false],['another-slot',false],['another-day',false]])('%s: only a matching saved group carries its station and load',(kind,expected)=>{
    const row={id:'previous',day,profileId,movementId,equipmentId,mode:'plates',perSide:false,weight:40,reps:7}
    if(kind==='other')row.profileId='q'
    if(kind==='another-slot')row.planSlotId='other-slot'
    if(kind==='another-day')row.day='2020-02-02'
    env.store.document.sets=[row]
    env.store.device.gymModeByProfile={p:'generic'}
    env.store.device.friendTrialSessions={p:{active:kind==='ended'?null:{day,ids:['previous'],startedAt:Date.now()}}}
    const ctx={profileId,day,movementId,equipmentId,mode:'plates',repeatFromId:row.id}
    const view=render(SetSheet,ctx)
    expect(find(view,p=>p.inputMode==='decimal').props.value).toBe(expected?40:'')
    if(expected) {
      save(view)
      const saved=env.store.commit.mock.calls[0][0].sets
      expect(saved[0]).toBe(row)
      expect(saved[1]).toMatchObject({profileId,equipmentId,movementId,mode:'plates',weight:40,reps:7})
      expect(saved[1]).toMatchObject({planIntentVersion:1,planSlotId:null})
      expect(saved[1].id).not.toBe(row.id)
    }
  })
})

it('the original standalone leg-raise defaults to bodyweight without requiring the map, never changes a prior row',()=>{
  const movementId='equipment:eq-09',ctx={day:localDate(),movementId}
  env.store.device.gymModeByProfile={p:'generic'}
  expect(find(render(SetSheet,ctx),p=>p.inputMode==='decimal')).toBeFalsy()
  env.slots=[]
  const old={...fields,...ctx,id:'original',equipmentId:'',mode:'total',weight:7,reps:6}
  env.store.document.sets=[old]
  expect(find(render(SetSheet,{editId:old.id}),p=>p.inputMode==='decimal').props.value).toBe(7)
  expect(env.store.commit).not.toHaveBeenCalled()
})

it('explicitly choosing an own newly named map station offers its mode and does not auto-copy an unidentified historical load',()=>{
  const movementId='preset:machine-shoulder-press',ctx={day:localDate(),movementId,equipmentId:''}
  env.store.profile={id:'p',gymMode:'generic',gymMap:{version:1,stations:[{id:'gym-station:new',movementId,label:'新命名',loadContext:'machine:新命名',mode:'plates',x:0,y:0}]}}
  env.store.document.profiles=[env.store.profile]
  env.store.document.sets=[{...fields,...ctx,id:'unknown',weight:77,reps:5,mode:'plates'}]
  const view=render(SetSheet,ctx)
  find(view,p=>p['aria-label']==='器械标记（选填）').props.onClick()
  expect(env.picker.options).toContainEqual(expect.objectContaining({value:'machine:新命名',label:'新命名'}))
  env.picker.onPick('machine:新命名')
  expect(find(render(SetSheet,ctx),p=>p.inputMode==='decimal').props).toMatchObject({value:'',unit:'kg 每侧'})
  expect(env.store.document.sets[0]).not.toHaveProperty('loadContext')
  expect(env.store.commit).not.toHaveBeenCalled()
})
