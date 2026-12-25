import { it, expect } from 'vitest'
import { normalizeSchemes, newDeviceDocument, exportBackup, importBackup } from '../src/core/schema.js'
import { applyRemote, collectItems } from '../src/core/cloudSync.js'
import { dayPlan } from '../src/core/plans.js'

it('独立方案内容相同但启用日不同，重载和增量合并后仍可查旧计划且不会发布删除', () => {
  const base = newDeviceDocument()
  const prior = { ...base.plans[0], id: 'earlier', active: false, updatedAt:'2026-11-01T00:00:00Z' }
  const current = { ...prior, id: 'later', active: true, weekStart:'2026-12-21', previousSchemeId:prior.id, updatedAt:'2026-12-20T00:00:00Z' }
  const restored = importBackup(exportBackup({ ...base, plans:[prior,current] }))
  const rows = [{ kind:'scheme', item_id:current.id, payload:current, updated_at:current.updatedAt }]
  const synced = applyRemote({ ...base, plans:[prior] }, rows).document
  for (const doc of [restored,synced]) {
    expect(dayPlan(doc, prior.profileId,'2026-12-20').scheme.id).toBe(prior.id)
    expect(dayPlan(doc, prior.profileId,'2026-12-22').scheme.id).toBe(current.id)
    expect(collectItems(doc).filter(x => x.kind === 'scheme' && !x.deleted).map(x => x.id).sort()).toEqual(['earlier','later'])
    expect(doc._tombstones[prior.id]).toBeUndefined()
    expect(normalizeSchemes(doc)).toEqual(doc)
  }
})

it('多个不同 ID 同时生效且时间相同，输入顺序不同也选择相同方案', () => {
  const base = newDeviceDocument()
  const a = {...base.plans[0],id:'a'}, b = {...a,id:'b'}
  const selected = plans => normalizeSchemes({...base,plans}).plans.find(p=>p.active)?.id
  expect(selected([a,b])).toBe(selected([b,a]))
})
