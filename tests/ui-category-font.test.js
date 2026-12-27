import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
const file = path => readFileSync(new URL(path, import.meta.url), 'utf8')
describe('same-level category controls share the subtext type size', () => {
  const css = file('../src/styles.css')
  it('uses 13px for ordinary chips and trend category chips, not a body-text override', () => {
    expect(css).toMatch(/\.chip\s*\{[^}]*font-size:\s*var\(--fs-sub\)/s)
    expect(css).toMatch(/\.chips--segmented \.chip\s*\{[^}]*font-size:\s*var\(--fs-sub\)/s)
  })
  it('preserves actual action tiles and the free-training body-part selector sizes', () => {
    expect(css).toMatch(/\.chips--tiles \.chip\s*\{[^}]*font-size:\s*var\(--fs-body\)/s)
    expect(file('../src/ux-today.css')).toMatch(/\.ux-generic-picker \.picker-parts-rail > button\s*\{[^}]*font-size:\s*var\(--fs-sub\)/s)
  })
})
