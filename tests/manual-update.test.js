import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import * as updater from '../src/components/UpdateCard.jsx'

describe('关于页手动更新', () => {
  it('保留品牌与版本，原生支持时提供检查按钮', () => {
    expect(typeof updater.default).toBe('function')
    const shell = { getUpdateStatus: () => '{"state":"idle"}', checkForUpdates: () => true, applyUpdate: () => true }
    const html = renderToStaticMarkup(h(updater.default, { shell, version: '1.0.30' }))
    expect(html).toContain('软件更新')
    expect(html).toContain('检查更新')
    expect(html).toContain('自动更新已开启')
  })

  it('旧安卓壳明确显示需要升级安装包，不能误触发检查或重载', () => {
    expect(updater.readUpdateStatus({ markReady() {} })).toEqual({ state: 'legacy', version: '' })
    expect(updater.performUpdateAction({}, { state: 'legacy' })).toBe(false)
  })

  it('检查和已下载的安装包使用不同操作，繁忙时不重复调用', () => {
    const shell = { getUpdateStatus: () => '{"state":"ready","version":"1.0.31"}', checkForUpdates: vi.fn(() => true), applyUpdate: vi.fn(() => true) }
    expect(updater.readUpdateStatus(shell)).toEqual({ state: 'ready', version: '1.0.31' })
    expect(updater.performUpdateAction(shell, { state: 'idle' })).toBe(true)
    expect(updater.performUpdateAction(shell, { state: 'downloading' })).toBe(false)
    expect(updater.performUpdateAction(shell, { state: 'ready' }, true)).toBe(false)
    expect(shell.applyUpdate).not.toHaveBeenCalled()
    expect(updater.performUpdateAction(shell, { state: 'ready' })).toBe(true)
    expect(shell.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(shell.applyUpdate).toHaveBeenCalledTimes(1)
  })

  it('桥接返回损坏的数据或异常，回到可重试状态', () => {
    const bridge = { getUpdateStatus: () => 'invalid', checkForUpdates: () => { throw Error('offline') }, applyUpdate: () => false }
    expect(updater.readUpdateStatus(bridge)).toEqual({ state: 'error', version: '' })
    expect(updater.performUpdateAction(bridge, { state: 'error' })).toBe(false)
  })
})
