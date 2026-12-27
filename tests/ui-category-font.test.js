import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
const file = path => readFileSync(new URL(path, import.meta.url), 'utf8')
describe('same-level category controls share the subtext type size', () => {
  const css = file('../src/styles.css')
  it('uses 13px for ordinary chips and trend category chips, not a body-text override', () => {
    expect(css).toMatch(/\.chip\s*\{[^}]*font-size:\s*var\(--fs-sub\)/s)
    expect(css).toMatch(/\.chips--segmented \.chip\s*\{[^}]*font-size:\s*var\(--fs-sub\)/s)
  })
  it('uses one flat material for all secondary category rails including the separate guest picker', () => {
    const block = css.match(/:is\(\.chips--parts, \.chips--metrics, \.chips--sports, \.chips--segmented, \.chips--compact, \.picker-parts-rail\)\s*\{([^}]*)\}/s)?.[1] || ''
    expect(block).toContain('--choice-groove: var(--surface-2)')
    expect(block).toContain('--choice-groove-shadow: none')
    expect(block).toContain('--choice-ceramic: var(--track-on)')
    expect(block).toContain('--choice-shadow: var(--shadow-seg)')
    const picker = file('../src/ux-today.css')
    expect(picker).toMatch(/\.picker-parts-rail > button\[aria-pressed="true"\]::before\s*\{[^}]*var\(--choice-ceramic\)[^}]*var\(--choice-shadow\)/s)
  })
  it('preserves actual action tiles and the free-training body-part selector sizes', () => {
    expect(css).toMatch(/\.chips--tiles \.chip\s*\{[^}]*font-size:\s*var\(--fs-body\)/s)
    expect(file('../src/ux-today.css')).toMatch(/\.ux-generic-picker \.picker-parts-rail > button\s*\{[^}]*font-size:\s*var\(--fs-sub\)/s)
  })
})
