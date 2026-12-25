import { describe, expect, it } from 'vitest'
import { createLayerStack } from '../src/hooks/layerStack.js'

describe('atomic modal/navigation transitions', () => {
  it('native transition keeps a back action registered while replacing stacked sheets', () => {
    const canClose = []
    const stack = createLayerStack({}, { setCanCloseLayer: v => canClose.push(v) })
    stack.open('history'); stack.open('set'); stack.open('replace')
    stack.replaceTail('history', ['map-pick'])
    expect(stack.stack).toEqual(['map-pick'])
    const release = stack.registerBackGuard('map-pick', () => {
      stack.replaceTail('map-pick', ['history', 'set'])
      return false
    })
    expect(stack.back()).toBe(true)
    expect(stack.stack).toEqual(['history','set'])
    expect(canClose.every(Boolean)).toBe(true)
    release()
    stack.back(); stack.back()
    expect(canClose.at(-1)).toBe(false)
  })
  it('browser replacing nonempty tail never consumes or duplicates history guard', () => {
    const ops = []
    const stack = createLayerStack({ pushState: () => ops.push('push'), back: () => ops.push('back') })
    stack.open('set'); stack.open('replace')
    stack.replaceTail('set',['map-pick'])
    stack.open('equipment')
    stack.pop()
    expect(stack.stack).toEqual(['map-pick'])
    stack.registerBackGuard('map-pick', () => {
      stack.replaceTail('map-pick',['set'])
      return false
    })
    stack.pop()
    expect(stack.stack).toEqual(['set'])
    expect(ops).toEqual(['push','push','push'])
    stack.close('set')
    expect(ops.at(-1)).toBe('back')
  })
})
