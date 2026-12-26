import { describe, expect, it, vi, beforeEach } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as equipment from '../src/core/equipment.js'
import { movementOptions, EQUIPMENT_BY_ID } from '../src/core/movements.js'
import { newDeviceDocument, makeSet, withSet } from '../src/core/schema.js'
import { saveDocument, saveDevice } from '../src/core/store.js'
import { StoreProvider } from '../src/state/StoreContext.jsx'
import MapPage from '../src/pages/MapPage.jsx'
import TodayView, {MoveActions} from '../src/pages/TodayView.jsx'
import SetSheet from '../src/components/SetSheet.jsx'
import ReplaceSheet from '../src/components/ReplaceSheet.jsx'
import {templateList, TEMPLATES} from '../src/data/planTemplates.js'

const noop = () => {}
const layers = {open:noop,close:noop,isOpen:()=>false}
const day = '2026-12-14'
beforeEach(() => vi.setSystemTime(new Date(2026, 11, 14, 12)))

function seeded(mode) {
  const doc = newDeviceDocument()
  if (mode) doc.profiles[0].gymMode = mode
  return doc
}
const render = (ui, doc, device={}) => {
  const data = new Map()
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key,value) => data.set(key,String(value)), removeItem: key => data.delete(key) }
  saveDocument(storage, doc)
  saveDevice(storage, device)
  return renderToStaticMarkup(h(StoreProvider,{storage},ui))
}
const move = {id:'preset:leg-press',pointId:'eq-26'}
const prior = {id:'rec-1',profileId:'p',day:'2026-12-10',movementId:move.id,equipmentId:'eq-26',mode:'total',weight:30,reps:12}
const today = {...prior,id:'rec-today',day}
describe('gym mode keeps legacy map behavior and makes new generic records independent',()=>{
  it('resolves an explicit per-profile choice, explicit profile default, and legacy mapped default',()=>{
    expect(equipment.gymModeFor?.({},{})).toBe('mapped')
    expect(equipment.gymModeFor?.({},{gymMode:'generic'})).toBe('generic')
    expect(equipment.gymModeFor?.({gymMode:'mapped'},{gymMode:'generic'})).toBe('generic')
    expect(equipment.gymModeFor?.({gymModeByProfile:{a:'mapped'}},{id:'a',gymMode:'generic'})).toBe('mapped')
    expect(equipment.gymModeFor?.({gymMode:'bad'},{gymMode:'generic'})).toBe('generic')
  })
  it('generic mode never guesses a physical station even from a mapped past record, template point or equipment-only ID',()=>{
    const options={profileId:'p',move,gymMode:'generic'}
    expect(equipment.resolveEquipmentForMove([prior],options)).toBe('')
    expect(equipment.resolveEquipmentForMove([],options)).toBe('')
    expect(equipment.resolveEquipmentForMove([], {...options,move:{id:'equipment:eq-16'}})).toBe('')
  })
  it('generic continuation remains generic even if prior session has a mapped station',()=>{
    expect(equipment.defaultEquipmentForDay([prior,today],{profileId:'p',move,day,free:true,gymMode:'generic'})).toBe('')
    expect(equipment.defaultEquipmentForDay([prior,today],{profileId:'p',move,day,gymMode:'generic'})).toBe('')
  })
  it('mapped defaults and historical station choices are exactly unchanged',()=>{
    expect(equipment.resolveEquipmentForMove([prior],{profileId:'p',move})).toBe('eq-26')
    expect(equipment.defaultEquipmentForDay([prior,today],{profileId:'p',move,day,free:true})).toBe('eq-26')
  })
  it('generic movement options contain presets and custom movements, not built-in map-only stations',()=>{
    const custom={id:'custom:x',name:'新动作'}
    const generic=movementOptions([custom],{gymMode:'generic'})
    expect(generic.some(x=>x.id==='preset:leg-press')).toBe(true)
    expect(generic).toContainEqual(custom)
    expect(generic.some(x=>x.id.startsWith('equipment:'))).toBe(false)
    expect(movementOptions([]).some(x=>x.id.startsWith('equipment:'))).toBe(true)
  })
  it('generic plan templates cannot contain station-bound moves or pointIds; old templates are unchanged',()=>{
    const generic=templateList('generic')
    expect(generic.map(x=>x.key)).toEqual(['generic-balanced','blank'])
    expect(generic.every(t=>Object.values(t.days).every(d=>d.moves.every(m=>!m.pointId&&!m.id.startsWith('equipment:'))))).toBe(true)
    expect(templateList().map(x=>x.key)).toEqual(['balanced','blank'])
    expect(TEMPLATES.balanced.days[1].moves.some(m=>m.id==='equipment:eq-16')).toBe(true)
  })
  it('generic map is neutral opt-in and does not mount the configured place',()=>{
    const node=h(MapPage,{layers,onStartSet:noop,onUseAsReplacement:noop,focus:null})
    const generic=render(node,seeded('generic'))
    expect(generic).toContain('启用这份地图')
    expect(generic).not.toContain('class="map-viewport"')
    const optIn = seeded('generic')
    const html = render(node,optIn,{gymModeByProfile:{[optIn.profiles[0].id]:'mapped'}})
    expect(html).toContain('class="map-viewport"')
    expect(html).toContain('关闭这份地图')
    const existing = render(node,seeded())
    expect(existing).toContain('class="map-viewport"')
    expect(existing).not.toContain('关闭这份地图')
  })
  it('generic day keeps training entry and grouping but does not link movements to gym stations',()=>{
    const node=h(TodayView,{day,onDay:noop,onLocate:noop,onOpenSet:noop,onOpenReplace:noop,onOpenSport:noop})
    const generic=render(node,seeded('generic'))
    expect(generic).toContain('倒蹬，记一组')
    expect(generic).toContain('自由加练')
    expect(generic).not.toContain('aria-label="定位 倒蹬"')
    expect(render(node,seeded())).toContain('aria-label="定位 倒蹬"')
  })
  it('generic new set dialog suppresses inherited fixed station and map selection, editing an existing set keeps its station',()=>{
    let doc=seeded('generic')
    const profileId=doc.profiles[0].id
    const rec=makeSet({profileId,day,movementId:move.id,equipmentId:'eq-26',mode:'total',weight:30,reps:12})
    doc=withSet(doc,rec)
    const base={open:true,openPicker:noop,openDate:noop,onClose:noop,onReplace:noop}
    const generic=render(h(SetSheet,{...base,ctx:{movementId:move.id,equipmentId:'eq-26',day}}),doc)
    expect(generic).not.toContain('set-equipment-change')
    expect(generic).not.toContain('set-equipment-row')
    const edit=render(h(SetSheet,{...base,ctx:{editId:rec.id,day}}),doc)
    expect(edit).toContain('class="set-equipment-name">'+equipment.equipmentLabel(EQUIPMENT_BY_ID['eq-26'])+'</span>')
    expect(edit).not.toContain('set-equipment-change')
  })
  it('generic management hides replacement but keeps explicit plan controls',()=>{
    const html=renderToStaticMarkup(h(MoveActions,{move:{...move,name:'倒蹬',altId:'preset:leg-extension'},generic:true,substituted:true,canSkip:true,onReplace:noop,onSkip:noop,onAlt:noop}))
    expect(html).not.toContain('换器械')
    expect(html).not.toContain('恢复默认')
    expect(html).toContain('改练')
    expect(html).toContain('今日跳过')
  })
  it('generic stale replacement sheet does not offer fixed map routes',()=>{
    const html=render(h(ReplaceSheet,{open:true,ctx:{movementId:move.id,equipmentId:'',day,mode:'total'},onClose:noop}),seeded('generic'))
    expect(html).not.toContain('去地图自选其他器械')
  })
})
