import { describe, it, expect, vi, beforeEach } from 'vitest'
import DateSheet from '../src/components/DateSheet.jsx'
import { localDate } from '../src/core/date.js'
const env = vi.hoisted(() => ({ month: undefined, store: { document: { sets: [], sports: [] }, profile: { id: 'p' } } }))
vi.mock('react', async actual => ({ ...await actual(), useMemo: fn => fn(), useState: init => [env.month ?? init(), next => { env.month = next }] }))
vi.mock('../src/state/StoreContext.jsx', () => ({ useStore: () => env.store }))
function find(node, pred) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) return node.map(child => find(child, pred)).find(Boolean)
  return pred(node.props ?? {}) ? node : find(node.props?.children, pred)
}
describe('date sheet navigation', () => {
  beforeEach(() => { env.month = undefined })
  it('allows returning to today after browsing another month even when today is selected', () => {
    const today = localDate(), onPick = vi.fn(), onClose = vi.fn()
    const props = { value: today, onPick, onClose, open: true }
    expect(find(DateSheet(props), p => p.children === '回到今天').props.disabled).toBe(true)
    const calendar = find(DateSheet(props), p => typeof p.onMonth === 'function')
    calendar.props.onMonth(today.startsWith('2020-01') ? '2020-02' : '2020-01')
    const todayButton = find(DateSheet(props), p => p.children === '回到今天')
    expect(todayButton.props.disabled).toBe(false)
    todayButton.props.onClick()
    expect(onClose).toHaveBeenCalledOnce()
    expect(onPick).toHaveBeenCalledWith(today)
  })
})
