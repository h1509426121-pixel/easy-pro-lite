import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../src/ux-settings.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const scope = '.drawer-body[data-settings-view="main"]'
const rules = (selector) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter(match => match[1].trim() === `${scope}${selector ? ' ' + selector : ''}`)
  .map(match => match[2]).join('\n')

describe('confirmed UI handoff: main settings only', () => {
  it('uses consistent section, profile, and row dimensions without a new layout', () => {
    expect(rules('')).toMatch(/gap:\s*18px/)
    expect(rules('> .group .group-title')).toMatch(/margin:\s*0 0 8px 2px/)
    expect(rules('> .group .group-title')).toMatch(/color:\s*var\(--ink-3\)/)
    expect(rules('> .profile-card .avatar')).toMatch(/width:\s*44px;\s*height:\s*44px;\s*font-size:\s*1.125rem/)
    expect(rules('> .profile-card .list-main')).toMatch(/gap:\s*3px/)
    expect(rules('> .profile-card .list-title')).toMatch(/font-size:\s*1rem;\s*font-weight:\s*600/)
    expect(rules('.list-row')).toMatch(/min-height:\s*52px/)
  })
  it('draws exactly one inset divider rather than a full-width border', () => {
    expect(rules('.list-group > li + li')).toMatch(/border-top:\s*0/)
    const divider = rules('.list-group > li + li::before')
    expect(divider).toMatch(/inset:\s*0 var\(--pad\) auto/)
    expect(divider).toMatch(/height:\s*1px/)
    expect(divider).toMatch(/background:\s*var\(--line\)/)
    expect(divider).toMatch(/pointer-events:\s*none/)
  })
  it('keeps the existing chip interaction but uses the shared flat material', () => {
    const theme = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8').match(/:is\(\.chips--parts,[^)]*\.chips--compact,[^)]*\)\s*\{([^}]*)\}/s)[1]
    expect(theme).toMatch(/--choice-groove:\s*var\(--surface-2\)/)
    expect(theme).toMatch(/--choice-groove-shadow:\s*none/)
    expect(theme).toMatch(/--choice-ceramic:\s*var\(--track-on\)/)
    expect(theme).toMatch(/--choice-shadow:\s*var\(--shadow-seg\)/)
  })
})
