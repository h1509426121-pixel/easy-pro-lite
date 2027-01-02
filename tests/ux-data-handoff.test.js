import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../src/ux-data.css', import.meta.url), 'utf8')
const readRule = selector => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return css.match(new RegExp(escaped + '\\s*\\{([^}]*)\\}'))?.[1] || ''
}
const expectDeclarations = (selector, declarations) => {
  const rule = readRule(selector)
  expect(rule, selector).not.toBe('')
  for (const declaration of declarations) expect(rule, selector).toContain(declaration)
}
describe('data presentation handoff', () => {
  it('updates the data panel spacing while preserving global reusable tokens', () => {
    expectDeclarations('.track .panel[data-screen="data"]', ['padding-top: 4px'])
    expectDeclarations('.page-inner.data-page', ['gap: var(--stack-gap)'])
    expectDeclarations('.data-page .data-summary-grid', ['gap: var(--stack-gap)'])
    expectDeclarations('.data-page .data-summary-card', ['gap: 5px'])
  })
  it('uses the existing scalable 32px token for bold tabular summary values', () => {
    expectDeclarations('.data-page .data-summary-value', ['gap: 6px', 'font-variant-numeric: tabular-nums'])
    expectDeclarations('.data-page .data-summary-value .t-display', ['font-size: var(--fs-display)', 'font-weight: 700', 'letter-spacing: -0.025em'])
    expectDeclarations('.data-page .data-summary-meta, .data-page .data-summary-sports', ['color: var(--ink-3)'])
  })
  it('makes progress rows readable and identically styled in home and all-growth detail', () => {
    expectDeclarations('.data-page .data-growth-card', ['padding-top: 14px', 'padding-bottom: 8px'])
    expectDeclarations('.data-page .data-growth-card .card-head', ['margin-bottom: 6px'])
    expectDeclarations('.data-growth-list li .record', ['min-height: 56px', 'padding-block: 6px'])
    expectDeclarations('.data-growth-list .record .list-main', ['gap: 2px'])
    expectDeclarations('.data-growth-list .record .list-title', ['font-weight: 500'])
    expectDeclarations('.data-growth-list .record .growth-date', ['color: var(--ink-3)'])
  })
  it('keeps every portion of the progress delta green, including its full unbroken unit', () => {
    expectDeclarations('.data-growth-list .record .delta', ['color: var(--ok)', 'font-variant-numeric: tabular-nums', 'align-items: baseline'])
    expectDeclarations('.data-growth-list .delta .delta-num', ['font-size: 1.125rem', 'font-weight: 600', 'color: inherit', 'text-align: right'])
    expectDeclarations('.data-growth-list .delta .delta-unit', ['font-size: var(--fs-cap)', 'color: inherit', 'white-space: nowrap'])
  })
  it('retains the three-column body indicators and full-size entry controls', () => {
    expectDeclarations('.data-page .data-body-card', ['padding-top: 12px', 'padding-bottom: 6px'])
    expectDeclarations('.data-page .data-body-card .body-grid', ['margin-top: 10px'])
    expectDeclarations('.data-page .data-body-card .body-cell strong', ['font-size: 1.375rem', 'line-height: 1.4'])
    expectDeclarations('.data-page .data-body-card .body-value', ['column-gap: 4px'])
  })
})
