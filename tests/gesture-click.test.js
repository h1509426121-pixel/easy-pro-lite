import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal(),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, vi.fn()],
  useMemo: (factory) => factory(),
  useCallback: (callback) => callback,
  useRef: (current) => ({ current }),
  useEffect: () => {},
  useLayoutEffect: () => {},
}))
vi.mock('react-dom', async (importOriginal) => ({ ...await importOriginal(), createPortal: (node) => node }))
vi.mock('../src/hooks/useKeyboardInset.js', () => ({ useKeyboardInset: () => 0 }))
vi.mock('../src/state/StoreContext.jsx', () => ({ useStore: () => ({
  profile: { id: 'test' }, document: { sets: [], movements: [], profiles: [{ id: 'test' }] }, device: {},
}) }))
vi.mock('../src/hooks/useProfileScoped.js', () => ({ default: (_, initial) => [initial, vi.fn()] }))

import { MappedGymPage as MapPage } from '../src/pages/MapPage.jsx'
import { Sheet } from '../src/components/Sheet.jsx'
import { useSwipeTrack } from '../src/hooks/useSwipeTrack.js'
import ChipGroup from '../src/components/ChipGroup.jsx'
import SetSheet from '../src/components/SetSheet.jsx'

function find(node, className) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) return node.map((child) => find(child, className)).find(Boolean)
  if (node.props?.className?.split(' ').includes(className)) return node
  return find(node.props?.children, className)
}

function findMetric(node) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) return node.map(findMetric).find(Boolean)
  if (node.props?.incProps) return node
  return findMetric(node.props?.children)
}

function fixture() {
  vi.useFakeTimers()
  const doc = new EventTarget()
  doc.body = {}
  doc.elementFromPoint = () => ({ closest: () => ({ dataset: { eq: 'eq-31' } }) })
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', { document: doc, innerWidth: 390 })
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  const node = { ownerDocument: doc, clientWidth: 1560, style: { setProperty: vi.fn() },
    classList: { add: vi.fn(), remove: vi.fn() }, setPointerCapture: vi.fn(),
    getBoundingClientRect: () => ({ left: 0, top: 0 }) }
  const pointer = { pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0,
    clientX: 260, clientY: 400, currentTarget: node, target: { closest: () => null } }
  function nextPress() { doc.dispatchEvent(Object.assign(new Event('pointerdown'), pointerEventFields())) }
  function pointerEventFields() { return { pointerType: 'touch', isPrimary: true, button: 0 } }
  function click(detail = 1) {
    const event = Object.assign(new Event('click', { cancelable: true }), { detail })
    // 新浮层 / 下一页的按钮已经不在手势起始组件内，只有 document 捕获能隔离。
    return doc.dispatchEvent(event)
  }
  return { doc, node, pointer, nextPress, click }
}

afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('跨组件手势补发点击', () => {
  it('哑铃区抬手打开详情后，不会触发新出现的任意控件；下一次真实点按立即放行', () => {
    const { node, pointer, click, nextPress } = fixture()
    const open = vi.fn()
    const map = MapPage({ layers: { open, close: vi.fn(), isOpen: () => false } })
    const viewport = find(map, 'map-viewport')
    viewport.props.ref.current = node
    viewport.props.onPointerDown({ ...pointer, type: 'pointerdown' })
    viewport.props.onPointerUp({ ...pointer, type: 'pointerup' })
    expect(open).toHaveBeenCalledExactlyOnceWith('equipment')
    expect(click()).toBe(false)
    expect(click(0)).toBe(true)
    nextPress()
    expect(click()).toBe(true)
  })

  it('拖动地图后即使手指回到起点也不打开详情', () => {
    const { node, pointer, click } = fixture()
    const open = vi.fn()
    const map = MapPage({ layers: { open, close: vi.fn(), isOpen: () => false } })
    const viewport = find(map, 'map-viewport')
    viewport.props.ref.current = node
    viewport.props.onPointerDown({ ...pointer, type: 'pointerdown' })
    viewport.props.onPointerMove({ ...pointer, clientX: 310 })
    viewport.props.onPointerMove(pointer)
    viewport.props.onPointerUp({ ...pointer, type: 'pointerup' })
    expect(open).not.toHaveBeenCalled()
    expect(click()).toBe(false)
  })

  it('下拉关闭弹层后，即使点击重落到下方页面，也不会执行第二次操作', () => {
    const { node, pointer, click, nextPress } = fixture()
    const onClose = vi.fn()
    const sheet = Sheet({ open: true, onClose, label: '测试' })
    const panel = find(sheet, 'sheet')
    panel.props.ref.current = node
    const end = { ...pointer, target: { closest: (selector) => selector.includes('.sheet-head') ? {} : null } }
    panel.props.onPointerDown(end)
    panel.props.onPointerMove({ ...end, clientY: 520 })
    panel.props.onPointerUp({ ...end, clientY: 520 })
    expect(onClose).toHaveBeenCalledOnce()
    expect(click()).toBe(false)
    nextPress()
    expect(click()).toBe(true)
  })

  it('横滑换页后，补发点击即使到了轨道外也不触发按钮', () => {
    const { node, pointer, click } = fixture()
    const onIndex = vi.fn()
    const api = useSwipeTrack({ count: 4, index: 0, onIndex, locked: false })
    api.ref.current = node
    api.handlers.onPointerDown(pointer)
    api.handlers.onPointerMove({ ...pointer, clientX: 60 })
    api.handlers.onPointerUp({ ...pointer, clientX: 60 })
    expect(onIndex).toHaveBeenCalledWith(1)
    expect(click()).toBe(false)
  })

  it('长按重量步进连发后，松手补发点击不能触发其它按钮', () => {
    const { pointer, click, nextPress } = fixture()
    const wrapper = SetSheet({ ctx: { day: '2026-12-19', movementId: 'preset:bench-press', equipmentId: 'eq-29' }, open: true })
    const form = wrapper.type(wrapper.props)
    const step = findMetric(form).props.incProps
    step.onPointerDown(pointer)
    vi.advanceTimersByTime(450)
    step.onPointerUp(pointer)
    expect(click()).toBe(false)
    nextPress()
    expect(click()).toBe(true)
  })

  it('胶囊拖动提交选项后，落到胶囊之外的补发点击也被拦住', () => {
    const { node, pointer, click } = fixture()
    const buttons = [0, 1].map((index) => ({ offsetLeft: index * 100, offsetTop: 0, offsetWidth: 100, offsetHeight: 44, dataset: {} }))
    node.querySelectorAll = () => buttons
    node.dataset = {}
    const onPick = vi.fn()
    const rail = ChipGroup({ label: '部位', items: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], value: 'a', onPick })
    rail.props.ref.current = node
    const start = { ...pointer, clientX: 50, target: { closest: () => buttons[0] } }
    rail.props.onPointerDown(start)
    rail.props.onPointerMove({ ...start, clientX: 150, cancelable: true, preventDefault: vi.fn(), stopPropagation: vi.fn() })
    rail.props.onPointerUp({ ...start, clientX: 150, stopPropagation: vi.fn() })
    expect(onPick).toHaveBeenCalledWith('b')
    expect(click()).toBe(false)
  })
})
