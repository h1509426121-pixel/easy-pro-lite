import { describe, expect, it } from 'vitest'

import { EXIT_MS, createLayerStack } from '../src/hooks/layerStack.js'

/** 假 history：pushState 占一条；back() 异步触发 popstate；userBack() 模拟系统返回键。 */
const fakeHistory = () => {
  const listeners = new Set()
  const state = { length: 1 }
  return {
    get length() {
      return state.length
    },
    pushState: () => {
      state.length += 1
    },
    back: () => {
      state.length -= 1
      queueMicrotask(() => listeners.forEach((fn) => fn()))
    },
    userBack: () => {
      state.length -= 1
      listeners.forEach((fn) => fn())
    },
    onPopstate: (fn) => listeners.add(fn),
  }
}

const setup = () => {
  const history = fakeHistory()
  const stack = createLayerStack(history)
  history.onPopstate(() => stack.pop())
  return { history, stack }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** 假壳：记下每次 setCanCloseLayer 通知；history 换成哨兵——壳环境下一次都不该碰。 */
const setupShell = () => {
  const calls = []
  const touched = []
  const history = { pushState: () => touched.push('pushState'), back: () => touched.push('back') }
  const stack = createLayerStack(history, { setCanCloseLayer: (value) => calls.push(value) })
  return { calls, touched, stack }
}

describe('弹层栈与系统返回键（浏览器 / PWA）', () => {
  it('单层：开一层占一条记录，关掉后消费掉，历史回到原样', async () => {
    const { history, stack } = setup()
    stack.open('set')
    expect(stack.stack).toEqual(['set'])
    expect(history.length).toBe(2)
    stack.close('set')
    await settle()
    expect(stack.stack).toEqual([])
    expect(history.length).toBe(1)
  })

  it('双层：连开两层也只占一条守卫记录，逐层关掉后不留死记录', async () => {
    const { history, stack } = setup()
    stack.open('set')
    stack.open('picker')
    expect(history.length).toBe(2)
    stack.close('picker')
    expect(stack.stack).toEqual(['set'])
    expect(history.length).toBe(2)
    stack.close('set')
    await settle()
    expect(stack.stack).toEqual([])
    expect(history.length).toBe(1)
  })

  it('系统返回键：每次只关最上层，栈里还有弹层就补回守卫记录', () => {
    const { history, stack } = setup()
    stack.open('settings')
    stack.open('settings-sub')
    history.userBack()
    expect(stack.stack).toEqual(['settings'])
    expect(history.length).toBe(2)
    history.userBack()
    expect(stack.stack).toEqual([])
    expect(history.length).toBe(1)
  })

  it('关掉下层会连带关掉上层，并消费掉守卫记录', async () => {
    const { history, stack } = setup()
    stack.open('history')
    stack.open('set')
    stack.close('history')
    expect(stack.stack).toEqual([])
    await settle()
    expect(history.length).toBe(1)
  })

  it('反复开关 10 轮双层，历史长度始终回到 1（不再累积死记录）', async () => {
    const { history, stack } = setup()
    for (let i = 0; i < 10; i += 1) {
      stack.open('set')
      stack.open('picker')
      stack.close('picker')
      stack.close('set')
      await settle()
      expect(history.length).toBe(1)
    }
  })

  it('主动返回还没落地就开新层：排队补记录，栈与历史都自洽', async () => {
    const { history, stack } = setup()
    stack.open('picker')
    stack.close('picker')
    stack.open('replace')
    expect(stack.stack).toEqual(['replace'])
    await settle()
    expect(stack.stack).toEqual(['replace'])
    expect(history.length).toBe(2)
  })

  it('同一层重复 open 不会多占记录；订阅者拿到最新快照', () => {
    const { history, stack } = setup()
    const seen = []
    const off = stack.subscribe((ids) => seen.push(ids))
    stack.open('set')
    stack.open('set')
    expect(stack.stack).toEqual(['set'])
    expect(history.length).toBe(2)
    stack.close('set')
    off()
    stack.open('other')
    expect(seen).toEqual([['set'], []])
  })
})

describe('弹层栈与系统返回键（安卓壳直连）', () => {
  it('退场动画时长是 190ms：弹层关掉后多留这么久再卸载', () => {
    expect(EXIT_MS).toBe(190)
  })

  it('开一层就通知原生「可以关」，关空立刻放行，全程不碰 history', () => {
    const { calls, touched, stack } = setupShell()
    stack.open('settings')
    expect(stack.stack).toEqual(['settings'])
    expect(calls).toEqual([true])
    stack.close('settings')
    expect(stack.stack).toEqual([])
    expect(calls).toEqual([true, false])
    expect(touched).toEqual([])
  })

  it('系统返回键（window.__easyProBack）每次只关最上层；栈空了再按也不会卡住，照样放行', () => {
    const { calls, stack } = setupShell()
    stack.open('settings')
    stack.open('settings-menu')
    stack.back()
    expect(stack.stack).toEqual(['settings'])
    stack.back()
    expect(stack.stack).toEqual([])
    stack.back()
    expect(stack.stack).toEqual([])
    expect(calls).toEqual([true, true, true, false, false])
  })

  it('反复开关 20 轮 + 快速连按：一次 history 都不碰，栈与原生状态始终自洽', () => {
    const { calls, touched, stack } = setupShell()
    for (let i = 0; i < 20; i += 1) {
      stack.open('set')
      stack.open('picker')
      stack.close('picker')
      stack.close('set')
      expect(stack.stack).toEqual([])
    }
    stack.open('settings')
    stack.open('settings-menu')
    stack.back()
    stack.back()
    stack.back()
    expect(stack.stack).toEqual([])
    expect(calls.at(-1)).toBe(false)
    expect(touched).toEqual([])
  })

  it('关掉下层连带关上层；同一层重复 open 不重复通知；订阅者拿到最新快照', () => {
    const { calls, stack } = setupShell()
    const seen = []
    const off = stack.subscribe((ids) => seen.push(ids))
    stack.open('history')
    stack.open('set')
    stack.open('set')
    expect(calls).toEqual([true, true])
    stack.close('history')
    expect(stack.stack).toEqual([])
    expect(calls).toEqual([true, true, false])
    off()
    stack.open('other')
    expect(seen).toEqual([['history'], ['history', 'set'], []])
  })

  it('返回键的返回值告诉原生有没有消费：关掉一层是 true，栈空了是 false（原生据此放行，返回键不卡死）', () => {
    const { stack } = setupShell()
    expect(stack.back()).toBe(false)
    stack.open('settings')
    expect(stack.back()).toBe(true)
    expect(stack.back()).toBe(false)
  })
})

describe('计划编辑层返回拦截', () => {
  it('浏览器：未保存时保留抽屉和唯一守卫记录，取消/重复返回也不泄露记录', async () => {
    const { history, stack } = setup()
    let attempts = 0
    const off = stack.registerBackGuard('planEditor', () => { attempts++; return false })
    stack.open('planEditor')
    stack.open('picker')
    history.userBack()
    expect(stack.stack).toEqual(['planEditor'])
    expect(attempts).toBe(0)
    for (let i = 0; i < 5; i++) {
      history.userBack()
      expect(stack.stack).toEqual(['planEditor'])
      expect(history.length).toBe(2)
    }
    expect(attempts).toBe(5)
    off()
    history.userBack()
    expect(stack.stack).toEqual([])
    expect(history.length).toBe(1)
  })

  it('安卓：选择器和导入先关闭，草稿层拒绝关闭时返回 true 防止退桌面；明确放弃后才关闭', () => {
    const { stack, touched, calls } = setupShell()
    let attempts = 0
    const off = stack.registerBackGuard('planEditor', () => { attempts++; return false })
    stack.open('planEditor')
    stack.open('picker')
    expect(stack.back()).toBe(true)
    expect(stack.stack).toEqual(['planEditor'])
    stack.open('planImport')
    expect(stack.back()).toBe(true)
    expect(stack.stack).toEqual(['planEditor'])
    expect(attempts).toBe(0)
    expect(stack.back()).toBe(true)
    expect(stack.back()).toBe(true)
    expect(attempts).toBe(2)
    expect(stack.stack).toEqual(['planEditor'])
    expect(calls.at(-1)).toBe(true)
    // Explicit close is for confirmed save/discard/import success, not user return.
    stack.close('planEditor')
    expect(stack.stack).toEqual([])
    expect(calls.at(-1)).toBe(false)
    expect(stack.back()).toBe(false)
    expect(touched).toEqual([])
    off()
  })

  it('无修改的编辑抽屉可直接返回，关闭后恢复主界面', () => {
    const { stack } = setupShell()
    stack.registerBackGuard('planEditor', () => true)
    stack.open('planEditor')
    expect(stack.back()).toBe(true)
    expect(stack.stack).toEqual([])
    expect(stack.back()).toBe(false)
  })
})

it('scope remount reuses the previous settings guard without an extra history entry',()=>{
 const events=[]
 const history={state:{easyProLayer:'settings'},pushState:()=>events.push('push'),replaceState:()=>events.push('replace'),back:()=>events.push('back')}
 const stack=createLayerStack(history)
 stack.open('settings',{reuseGuard:true})
 stack.open('settings-sub')
 expect(stack.stack).toEqual(['settings','settings-sub'])
 expect(events).toEqual(['replace'])
 stack.close('settings')
 expect(events).toEqual(['replace','back'])
})
