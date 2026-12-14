import { describe, expect, it } from 'vitest'

import { createLayerStack } from '../src/hooks/layerStack.js'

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

describe('弹层栈与系统返回键', () => {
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
