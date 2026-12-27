import { beforeEach, describe, expect, it, vi } from 'vitest'
import { localDate } from '../src/core/date.js'
import SetSheet from '../src/components/SetSheet.jsx'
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
  const pickSide = (checked, context = ctx) => find(render(SetSheet, context), p => p.type === 'checkbox').props.onChange({ target: { checked } })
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
    expect(metric('每侧').props.value).toBe('')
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

describe('generic pending save affordance and feedback',()=>{
  const ctx={movementId:fields.movementId,day:fields.day,equipmentId:''}
  const button=tree=>find(tree,p=>p.className?.includes('set-save'))
  const label=tree=>[button(tree).props.children].flat().join('')
  function generic(){
    Object.assign(env.store.profile,{gymMode:'generic'})
    env.store.document.profiles=[env.store.profile]
    env.store.document.plans=[]
  }
  it('clearly saves an incomplete draft, and never emits a growth or haptic event',()=>{
    generic()
    const notify=vi.fn()
    const view=render(SetSheet,ctx,{onTrainingSaved:notify})
    expect(label(view)).toBe('保存为待补')
    save(view)
    expect(env.store.commit).toHaveBeenCalledOnce()
    expect(env.store.commit.mock.calls[0][0].sets.at(-1)).toMatchObject({weight:null,reps:12})
    expect(notify).toHaveBeenCalledWith(null,'已保存待补')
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
      env.store.device.friendTrialSessions={p:{active:{day:today,ids:['first']}}}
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
      env.store.device.friendTrialSessions={p:{active:{day:today,ids:['latest']}}}
      const ctx={movementId,day:today,equipmentId:'',loadContext:'machine:乙',initialMode:'plates'}
      const view=render(SetSheet,ctx)
      expect(find(view,p=>p.label==='重量'&&p.unit).props).toMatchObject({value:'',unit:'kg 每侧'})
      env.slots=[]
      expect(find(render(SetSheet,{...ctx,loadContext:'machine:甲'}),p=>p.label==='重量'&&p.unit).props.value).toBe(20)
    } finally { vi.unstubAllEnvs() }
  })
  it('keeps two-argument notification for pending saves even in the friend trial',()=>{
    vi.stubEnv('VITE_EASY_FRIEND_TRIAL_STAGE1','true')
    try {
      generic()
      const notify=vi.fn()
      const view=render(SetSheet,ctx,{onTrainingSaved:notify})
      expect(label(view)).toBe('先存次数，重量后补')
      save(view)
      expect(notify).toHaveBeenCalledWith(null,'已保存待补')
      expect(notify.mock.calls[0]).toHaveLength(2)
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
    expect(label(render(SetSheet,ctx))).toMatch(/^保存第/)
    env.slots=[]
    env.store.document.sets=[{...fields,equipmentId:'',id:'warm',weight:0,reps:10,setType:'warmup'}]
    const edit={editId:'warm'}
    expect(label(render(SetSheet,edit))).toMatch(/^保存第/)
    find(render(SetSheet,edit),p=>p.label==='次数'&&p.unit).props.onChange('')
    expect(label(render(SetSheet,edit))).toBe('保存为待补')
  })
  it('legacy training keeps the original save label',()=>{
    expect(label(render(SetSheet,{...ctx,equipmentId:'eq-29'}))).toMatch(/^保存第/)
  })
})
