import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const root = new URL('../src/', import.meta.url)
const source = path => readFileSync(new URL(path, root), 'utf8')
const files = readdirSync(root, { recursive: true }).filter(path => path.endsWith('.css'))

describe('触屏视觉状态与真实选中态分离', () => {
  it('所有按下伪类都只允许有限动画，不永久覆盖背景、透明度、缩放或描边', () => {
    let rules = 0
    for (const path of files) {
      const css = source(path).replace(/\/\*[\s\S]*?\*\//g, '')
      for (const match of css.matchAll(/([^{}]*:active[^{}]*)\{([^{}]*)\}/g)) {
        rules++
        expect(match[2].trim(), path + ': ' + match[1]).toBe('animation: list-press-feedback 180ms var(--ease-out);')
      }
    }
    expect(rules).toBeGreaterThan(0)
    expect(source('styles.css')).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(source('components/muscle-figure.css')).toContain(".muscle-figure__area[aria-pressed='true']")
    expect(source('components/nutrition.css')).toContain('.nutrition-seg[aria-pressed=true]')
    expect(source('ux-personal-gym.css')).toContain('.personal-gym-cell.is-selected')
  })
  it('文件选择器区分指针和键盘，并把键盘轮廓绘制到可见标签', () => {
    const css = source('styles.css')
    expect(css).toContain('.file-focus-label:not([data-pointer-focus="true"]):has(input[type="file"]:focus-visible)')
    expect(source('components/health-data.css')).not.toContain('.health-file-label:focus-within')
    for (const path of ['HealthDataSheet.jsx','NutritionSheet.jsx','FreshOnboarding.jsx']) {
      expect(source('components/' + path)).toContain('<FilePickerLabel')
    }
  })
})
