import { describe, expect, it } from 'vitest'
import { parseChromeColor, resolveSystemBars, installSystemBars } from '../src/hooks/systemBars.js'

const shade = 'rgba(31, 27, 24, 0.4)'
const sheet = { kind: 'sheet', fullWidth: true, shade }
const drawer = { kind: 'drawer', fullWidth: true, shade: 'transparent' }

describe('原生系统栏视觉同步', () => {
  it('没有弹层时跟随主题与导航栏底色', () => {
    expect(resolveSystemBars('#F6F4EF', '#FFFFFF', [])).toEqual({ top: '#F6F4EF', bottom: '#FFFFFF' })
    expect(resolveSystemBars('#151311', '#211E1B', [])).toEqual({ top: '#151311', bottom: '#211E1B' })
  })
  it('底部弹层只压暗顶部，底栏贴合弹层表面', () => {
    expect(resolveSystemBars('#F6F4EF', '#FFFFFF', [sheet])).toEqual({ top: '#A09D99', bottom: '#FFFFFF' })
  })
  it('叠层保留真实遮罩，关一层不提前恢复主题', () => {
    expect(resolveSystemBars('#F6F4EF', '#FFFFFF', [sheet, sheet]).top).toBe('#6C6965')
    expect(resolveSystemBars('#F6F4EF', '#FFFFFF', [sheet]).top).toBe('#A09D99')
  })
  it('遮罩交接后仅最上层的真实背景参与状态栏颜色，关闭二级不变暗也不闪白', () => {
    const underlying = { ...sheet, shade: 'transparent' }
    expect(resolveSystemBars('#F6F4EF', '#FFFFFF', [underlying, sheet])).toEqual(resolveSystemBars('#F6F4EF', '#FFFFFF', [sheet]))
    expect(resolveSystemBars('#151311', '#211E1B', [underlying, sheet])).toEqual(resolveSystemBars('#151311', '#211E1B', [sheet]))
  })
  it('窄屏全屏设置不压暗，设置内弹层仍正常压暗', () => {
    expect(resolveSystemBars('#F6F4EF', '#FFFFFF', [drawer])).toEqual({ top: '#F6F4EF', bottom: '#F6F4EF' })
    expect(resolveSystemBars('#F6F4EF', '#FFFFFF', [drawer, sheet])).toEqual({ top: '#A09D99', bottom: '#FFFFFF' })
  })
  it('旧 APK 与浏览器没有新接口也可以启动', () => {
    expect(typeof installSystemBars({}, {})).toBe('function')
    expect(parseChromeColor('invalid')).toBeNull()
    expect(parseChromeColor('#fff')).toEqual([255, 255, 255, 1])
    expect(parseChromeColor('#1f1b1866')).toEqual([31, 27, 24, 0.4])
    expect(parseChromeColor('#1238')).toEqual([17, 34, 51, 136 / 255])
    expect(resolveSystemBars('#F6F4EF', '#fff', [{ ...sheet, shade: '#1f1b1866' }])).toEqual({ top: '#A09D99', bottom: '#FFFFFF' })
  })
})
