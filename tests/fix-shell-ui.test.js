import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import App, { beginMapPick, pickedSetContext, watchLocalDay } from '../src/App.jsx'
import { emptyDocument } from '../src/core/schema.js'
import { saveDocument } from '../src/core/store.js'
import { StoreProvider } from '../src/state/StoreContext.jsx'

afterEach(() => vi.useRealTimers())
it('零训练人不会白屏、不会因渲染复活旧档案，提供显式新建入口', () => {
  const data = new Map()
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) }
  const doc = emptyDocument()
  saveDocument(storage, doc)
  const html = renderToStaticMarkup(h(StoreProvider, {storage}, h(App)))
  expect(html).toContain('没有可用的训练人')
  expect(html).not.toContain('没有可显示的训练档案')
  expect(html).toContain('已删除的档案不会恢复')
  expect(html).toContain('新建本机训练人')
  expect(html).not.toContain('switch-pill')
})
it('持续在前台跨午夜无需切标签或刷新；再次聚焦不会重复触发；卸载时停止', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 59, 700))
  const source = new EventTarget()
  source.visibilityState = 'visible'
  const onChange = vi.fn()
  const stop = watchLocalDay('2026-12-31', onChange, source)
  vi.advanceTimersByTime(400)
  expect(onChange.mock.calls).toEqual([['2026-12-31','2027-01-01']])
  source.dispatchEvent(new Event('visibilitychange'))
  expect(onChange).toHaveBeenCalledTimes(1)
  stop()
  vi.advanceTimersByTime(86400100)
  expect(onChange).toHaveBeenCalledTimes(1)
})
it('编辑经地图选同动作器械保留输入与打开时基线，取消则还原原器械', () => {
  const draft = { day:'2026-12-24', equipmentId:'eq-29', mode:'total', perSide:false, weight:'53.5', reps:'8', note:'未保存' }
  const editBaseline = { id:'set-1', weight:48, updatedAt:'2026-12-24T13:00:00Z' }
  const pick = beginMapPick({ close: () => {}, pending: {movementId:'m', editId:'set-1', day:draft.day, draft, editBaseline} })
  expect(pickedSetContext(pick, 'eq-28')).toEqual({movementId:'m', day:draft.day, equipmentId:'eq-28', editId:'set-1', draft, editBaseline})
  expect(pickedSetContext(pick, pick.draft.equipmentId).equipmentId).toBe('eq-29')
})
