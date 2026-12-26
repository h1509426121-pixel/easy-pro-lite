import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import TrainingBuddySelector from '../src/components/TrainingBuddySelector.jsx'

const profiles = [{ id:'local-a', name:'甲' },{ id:'local-b', name:'乙' }]
const action = vi.fn()
const layers = { isOpen: id => id === 'training-buddy-selector', close: action }
const service = { enabled:true, account:{userId:'account-a'}, partners:[{id:'remote-b',name:'王',allow:true,allowForMe:true}], links:[], onRecord:action,onCloseBuddy:action,onInvite:action }
const render = props => renderToStaticMarkup(h(TrainingBuddySelector,{profiles,currentId:'local-a',onSelect:action,layers,service,...props}))

describe('training-person selector', () => {
  it('uses existing sheet and clearly distinguishes local selection from record-only buddies', () => {
    const html = render({})
    expect(html).toContain('role="dialog"')
    expect(html).toContain('aria-label="选择训练人"')
    expect(html).toContain('本机训练人')
    expect(html).toContain('aria-label="切换训练人：甲"')
    expect(html).toContain('aria-current="true"')
    expect(html).toContain('aria-label="切换训练人：乙"')
    expect(html).toContain('训练搭子')
    expect(html).toContain('王')
    expect(html).toContain('帮记')
    expect(html).not.toContain('切换训练人：王')
    expect(html).not.toContain('remote-b')
    expect(action).not.toHaveBeenCalled()
  })
  it('keeps local selection available when not authenticated or legacy shared is blocked; no remote data leaks', () => {
    const signedOut = render({service:{...service,account:null}})
    expect(signedOut).toContain('甲')
    expect(signedOut).toContain('开启训练搭子')
    expect(signedOut).not.toContain('王')
    expect(signedOut).not.toContain('帮记</button>')
    const blocked=render({service:{...service,blocked:true}})
    expect(blocked).toContain('关闭旧共享同步并开启训练搭子')
    expect(blocked).not.toContain('王')
    expect(blocked).toContain('乙')
    const off=render({service:{...service,enabled:false}})
    expect(off).toContain('本机训练人')
    expect(off).not.toContain('训练搭子')
    expect(action).not.toHaveBeenCalled()
  })
  it('still supports one local profile and no buddy without inventing any people', () => {
    const html=render({profiles:[profiles[0]],service:{enabled:true,account:{userId:'account-a'},partners:[],links:[]}})
    expect(html).toContain('aria-label="切换训练人：甲"')
    expect(html).not.toContain('切换训练人：乙')
    expect(html).toContain('添加训练搭子')
  })
})
