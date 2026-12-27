import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const todayCss=readFileSync(new URL('../src/ux-today.css',import.meta.url),'utf8')
const baseCss=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8')
const rule=(css,selector)=>css.split('{').slice(1).find((_,i)=>css.split('{')[i].trimEnd().endsWith(selector))?.split('}')[0]||''
const includes=(selector,...props)=>{
 const block=rule(todayCss,selector)
 for(const p of props) expect(block,selector).toContain(p)
}

describe('approved training handoff: local styles and exact geometry',()=>{
 it('keeps the fixed three-line rhythm, distinct targets, and long progress rows',()=>{
   includes('.today-view .move','padding-block: 10px')
   includes('.today-view .move-main','gap: 4px','min-height: 0')
   includes('.today-view .move-detail','gap: 4px')
   includes('.today-view .move-name','font-size: 1rem','font-weight: 600','line-height: 1.35')
   includes('.today-view .move-last','font-size: .875rem','font-variant-numeric: tabular-nums')
   includes('.today-view .move-meta.is-target .move-last','font-size: var(--fs-sub)','color: var(--ink-3)')
   includes('.today-view .set-progress','column-gap: 10px','fit-content(65%)')
   includes('.today-view .set-progress-bars','gap: 4px')
   includes('.today-view .set-progress-bars > i','width: 16px','height: 4px')
   includes('.today-view .set-progress-text','font-size: var(--fs-cap)','white-space: normal')
   includes('.today-view .move-icons','align-self: center','margin-top: 0')
 })
 it('does not add conditional plus button colors or alter the 36px visual / 48px touch dimensions already in the approved design',()=>{
   expect(rule(baseCss,'.add-set')).toContain('width: 48px; height: 48px')
   expect(rule(baseCss,'.add-set')).toContain('color: var(--accent-ink)')
   expect(rule(baseCss,'.add-set::before')).toContain('inset: 6px')
   expect(rule(baseCss,'.add-set::before')).toContain('background: var(--accent)')
   expect(todayCss).not.toContain('.add-set')
 })
 it('keeps the existing expanded row controls while aligning numerical columns',()=>{
   includes('.today-view .set-rows .record','font-variant-numeric: tabular-nums')
   includes('.today-view .set-rows .record > .t-sub','min-width: 0','overflow-wrap: anywhere')
 })
 it('sets the week calendar spacing and selected colors without changing today or state dot logic',()=>{
   includes('.card.week-calendar','padding: 6px 8px 12px')
   includes('.week-calendar .week-calendar-head','padding: 2px 4px 8px 8px')
   includes('.week-calendar .week-day','padding: 7px 0','gap: 4px')
   includes('.week-calendar .week-day strong','font-size: 1rem','font-weight: 600')
   includes('.week-calendar .week-day.is-active','background: var(--cal-selected-bg)','color: var(--accent-text)')
   includes('.week-calendar .week-day.is-active strong','color: var(--accent-text)')
   includes('.week-day-content .card-head .icon-btn','min-width: var(--tap)','min-height: var(--tap)')
   includes('.week-calendar .week-day.is-unplanned .day-dot','visibility: hidden')
   expect(todayCss.match(/[^{}]*\.day-dot\s*\{/g)).toEqual([expect.stringContaining('.is-unplanned .day-dot')])
 })
})
