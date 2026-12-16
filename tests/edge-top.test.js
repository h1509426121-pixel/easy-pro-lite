import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1]

function boot(shell) {
  const properties = {}
  const root = { dataset: {}, style: { setProperty: (key, value) => { properties[key] = value } } }
  const window = { EasyProShell: shell }
  runInNewContext(script, { window, document: { documentElement: root } })
  return { root, properties, window }
}

describe('顶部连续绘制与安全区', () => {
  it('普通浏览器不改变安全区来源', () => {
    expect(boot(undefined).root.dataset.shell).toBeUndefined()
  })
  it('旧壳保持原生上下占位', () => {
    expect(boot({}).root.dataset.shell).toBe('android')
    expect(boot({ getTopInset: () => -1 }).root.dataset.shell).toBe('android')
  })
  it('新壳首帧使用原生顶部安全区，旋转或系统变化可更新', () => {
    const { root, properties, window } = boot({ getTopInset: () => 34 })
    expect(root.dataset.shell).toBe('android-edge-top')
    expect(properties['--native-safe-top']).toBe('34px')
    window.__easyProTopInset(42)
    expect(properties['--native-safe-top']).toBe('42px')
    window.__easyProTopInset(-1)
    expect(properties['--native-safe-top']).toBe('42px')
  })
  it('新壳仅顶部使用原生数值，底部不重复占位', () => {
    expect(css).toContain("[data-shell='android-edge-top'] { --safe-top: var(--native-safe-top, env(safe-area-inset-top)); --safe-bottom: 0px; }")
  })
})
