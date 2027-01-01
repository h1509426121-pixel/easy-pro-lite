import { beforeEach, describe, expect, it, vi } from 'vitest'
import BodySheet from '../src/components/BodySheet.jsx'
import DataSheets from '../src/components/DataSheets.jsx'
import DataPage from '../src/pages/DataPage.jsx'
import { localDate, addDays } from '../src/core/date.js'
import { UnavailableRecordSheet } from '../src/components/Sheet.jsx'

const env = vi.hoisted(() => ({ pos: 0, slots: [], effects: [], store: {}, date: null }))
vi.mock('react', async actual => ({
  ...await actual(),
  useState: initial => {
    const i = env.pos++
    if (!(i in env.slots)) env.slots[i] = typeof initial === 'function' ? initial() : initial
    return [env.slots[i], value => { env.slots[i] = typeof value === 'function' ? value(env.slots[i]) : value }]
  },
  useRef: initial => { const i = env.pos++; return env.slots[i] ??= { current: initial } },
  useMemo: fn => fn(),
  useLayoutEffect: fn => { env.effects.push(fn) },
  useEffect: (fn, deps) => {
    const i = env.pos++, previous = env.slots[i]
    if (!previous || deps.length !== previous.length || deps.some((v, j) => !Object.is(v, previous[j]))) {
      env.slots[i] = deps
      env.effects.push(fn)
    }
  },
}))
vi.mock('../src/hooks/usePicker.js', () => ({ usePicker: () => ({ open: cfg => { env.date = cfg } }) }))
vi.mock('../src/state/StoreContext.jsx', () => ({ useStore: () => env.store }))

const today = localDate(), yesterday = addDays(today, -1), tomorrow = addDays(today, 1)
const original = { id:'body-1', profileId:'p', day: today, weight:70 }
const older = { id:'body-2', profileId:'p', day: yesterday, weight: 69 }
const future = { id:'body-3', profileId:'p', day: tomorrow, weight: 999 }
const invalid = { id:'body-4', profileId:'p', day:20261225, weight: 987 }
const document = () => ({ profiles:[{ id:'p', name:'合成' }, { id:'q', name:'另一人' }], movements:[], sets:[], sports:[], bodyStats:[original, older] })

function find(node,pred) {
  if (Array.isArray(node)) return node.map(n => find(n, pred)).find(Boolean)
  if (!node || typeof node !== 'object') return undefined
  return pred(node) ? node : find(node.props?.children,pred)
}
function textOf(node) {
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node && typeof node === 'object') return textOf(node.props?.children)
  return typeof node === 'string' || typeof node === 'number' ? String(node) : ''
}
function render(fn) {
  env.pos = 0; env.effects = []
  const tree = fn()
  env.effects.forEach(effect => effect())
  return tree
}
const body = (ctx = { id:'body-1', day: today }, open = true) => render(() => {
  const wrapper = BodySheet({ ctx, open, onClose: env.close })
  return wrapper.type === UnavailableRecordSheet ? wrapper : wrapper.type(wrapper.props)
})
const bodyDetail = (open = true) => render(() => DataSheets({ layers: { isOpen: key => key === 'bodyDetail' && open, close: env.close }, chart:null }))
const historyDetail = () => render(() => DataSheets({ layers: { isOpen: key => key === 'history', close: env.close }, chart:null }))
const weightInput = tree => find(tree, n => n.props['aria-label'] === '体重（kg）')
const input = (tree, value) => weightInput(tree).props.onInput({ currentTarget: { validity:{}, value } })
const clickDate = (tree, day) => {
  find(tree, n => n.props['aria-label'] === '日期').props.onClick()
  env.date.onPick(day)
}
const clickText = (tree, label) => find(tree, n => n.type === 'button' && textOf(n) === label).props.onClick()
const deleteBtn = tree => find(tree, n => n.props['aria-label']?.startsWith('删除'))
const saveBtn = tree => find(tree, n => n.type === 'button' && textOf(n) === '保存')
beforeEach(() => {
  env.slots=[]; env.pos=0; env.effects=[]; env.date=null; env.close=vi.fn()
  env.store = { document:document(), profile:{id:'p'}, commit:vi.fn(() => true) }
})
describe('body record date, ownership and save flow', () => {
  it('does not clear a manually entered value when selecting the same day', () => {
    input(body(), '72.5')
    clickDate(body(), today)
    expect(weightInput(body()).props.value).toBe('72.5')
  })
  it('does not clear new data when selecting the same day', () => {
    env.store.document.bodyStats=[]
    const ctx = { day:today }
    input(body(ctx),'72.5')
    clickDate(body(ctx),today)
    expect(weightInput(body(ctx)).props.value).toBe('72.5')
  })
  it('asks only for a dirty cross-day switch; keep draft or discard explicitly', () => {
    input(body(),'72.5')
    clickDate(body(),yesterday)
    let tree=body()
    expect(weightInput(tree).props.value).toBe('72.5')
    expect(saveBtn(tree).props.disabled).toBe(true)
    clickText(tree,'继续编辑')
    tree=body(); expect(weightInput(tree).props.value).toBe('72.5')
    clickDate(tree,yesterday)
    clickText(body(),'切换日期')
    expect(weightInput(body()).props.value).toBe(69)
    expect(env.store.commit).not.toHaveBeenCalled()
  })
  it('switches an unchanged form directly, without unnecessary prompts', () => {
    clickDate(body(),yesterday)
    const tree=body()
    expect(weightInput(tree).props.value).toBe(69)
    expect(textOf(tree)).not.toContain('未保存修改')
  })
  it('preserves a pinned create draft even if the original person disappears; never saves to the replacement', () => {
    env.store.document.bodyStats=[]
    const ctx={profileId:'p',day:today}
    input(body(ctx),'72.5')
    const oldSave=saveBtn(body(ctx)).props.onClick
    env.store.profile={id:'q'}
    env.store.document={...env.store.document, profiles:[{id:'q',name:'另一人'}],bodyStats:[{...original,id:'q-today',profileId:'q',weight:99}]}
    const tree=body(ctx)
    expect(weightInput(tree).props.value).toBe('72.5')
    expect(saveBtn(tree).props.disabled).toBe(true)
    expect(textOf(tree)).toContain('原训练人')
    saveBtn(tree).props.onClick()
    oldSave()
    expect(env.store.commit).not.toHaveBeenCalled()
  })
  it('preserves edit values and prevents deletion, save and stale date callbacks after profile switch', () => {
    const ctx={profileId:'p',id:original.id,day:today}
    input(body(ctx),'72.5')
    const prior=body(ctx)
    find(prior,n=>n.props['aria-label']==='日期').props.onClick()
    const stalePick=env.date.onPick
    const staleDelete=find(prior,n=>n.props.className?.includes('btn-danger')).props.onClick
    env.store.profile={id:'q'}
    env.store.document={...env.store.document, profiles:[{id:'q',name:'另一人'}],bodyStats:[{...original,id:'q-today',profileId:'q',weight:99}]}
    let tree=body(ctx)
    expect(weightInput(tree).props.value).toBe('72.5')
    expect(saveBtn(tree).props.disabled).toBe(true)
    const remove=find(tree,n=>n.props.className?.includes('btn-danger'))
    expect(remove.props.disabled).toBe(true)
    saveBtn(tree).props.onClick(); remove.props.onClick(); staleDelete(); stalePick(yesterday)
    tree=body(ctx)
    expect(weightInput(tree).props.value).toBe('72.5')
    expect(textOf(tree)).toContain('原训练人')
    expect(env.store.commit).not.toHaveBeenCalled()
  })
  it('keeps the legacy missing-edit guard and blocks a pinned edit that cannot be loaded', () => {
    env.store.document.bodyStats=[]
    expect(body({id:original.id,day:today}).type).toBe(UnavailableRecordSheet)
    const tree=body({profileId:'p',id:original.id,day:today})
    expect(saveBtn(tree).props.disabled).toBe(true)
    expect(textOf(tree)).toContain('未保存')
    input(tree,'72.5')
    saveBtn(body({profileId:'p',id:original.id,day:today})).props.onClick()
    expect(env.store.commit).not.toHaveBeenCalled()
  })
  it('shows the exact failed save reason in the visible form', () => {
    env.store.commit.mockImplementation((_doc,opts)=>{opts.onError?.('本机存储空间不足');return false})
    saveBtn(body()).props.onClick()
    expect(textOf(body())).toContain('本机存储空间不足')
    expect(env.close).not.toHaveBeenCalled()
  })
})
describe('body history deletion and truthful latest measurements', () => {
  it('requires a fresh confirmation after closing and reopening the list', () => {
    deleteBtn(bodyDetail()).props.onClick()
    expect(textOf(deleteBtn(bodyDetail()))).toBe('确认删除')
    bodyDetail(false); bodyDetail(false)
    expect(textOf(deleteBtn(bodyDetail()))).not.toBe('确认删除')
    deleteBtn(bodyDetail()).props.onClick()
    expect(env.store.commit).not.toHaveBeenCalled()
  })
  it('does not delete a newly revised remote row using an old confirmation', () => {
    deleteBtn(bodyDetail()).props.onClick()
    env.store.document={...env.store.document,bodyStats:[{...original,weight:72.5},older]}
    deleteBtn(bodyDetail()).props.onClick()
    expect(env.store.commit).not.toHaveBeenCalled()
    expect(textOf(bodyDetail())).toContain('请')
  })
  it('allows a no-op synced snapshot, with guarded commit and failure reason', () => {
    deleteBtn(bodyDetail()).props.onClick()
    env.store.document={...env.store.document,bodyStats:[{...original},older]}
    env.store.commit.mockImplementation((_doc,opts)=>{opts.onError?.('本机存储空间不足');return false})
    deleteBtn(bodyDetail()).props.onClick()
    const [next,opts]=env.store.commit.mock.calls[0]
    expect(next.bodyStats).toEqual([older])
    expect(opts.expectedDocument).toBe(env.store.document)
    expect(textOf(bodyDetail())).toContain('本机存储空间不足')
  })
  it('excludes future and invalid dates from current values and points but retains future editable rows', () => {
    env.store.document.bodyStats=[invalid,future,original,older]
    const home=render(()=>{ const wrapper=DataPage({}); return wrapper.type(wrapper.props) })
    expect(textOf(find(home,n=>n.props.className==='body-value'))).toContain('70')
    expect(textOf(home)).not.toContain('999')
    env.slots=[]
    const tree=bodyDetail()
    expect(textOf(find(tree,n=>n.props.className==='metric-latest'))).toContain('70')
    expect(find(tree,n=>Array.isArray(n.props.points)).props.points.map(p=>p.value)).toEqual([69,70])
    expect(textOf(find(tree,n=>n.props.className==='record body-history-row'&&textOf(n).includes('未来日期')))).toContain('999')
    expect(textOf(tree)).toContain('未来日期')
    expect(textOf(tree)).toContain('日期异常')
    expect(textOf(tree)).not.toContain('NaN')
    expect(env.store.document.bodyStats).toHaveLength(4)
  })
  it('does not crash history or silently count malformed dates as a day', () => {
    const a={id:'a',profileId:'p',day:20261225,mode:'total',movementId:'preset:bench-press',reps:8,weight:20}
    const b={...a,id:'b',day:today}
    env.store.document.sets=[a,b]
    const tree=historyDetail()
    expect(textOf(tree)).toContain('日期异常')
    expect(textOf(tree)).toContain('1天')
    expect(env.store.document.sets).toHaveLength(2)
  })
})
