import { describe, it, expect } from 'vitest'
import { buildPlanPrompt, parsePlanText } from '../src/core/planExchange.js'
import { movementOptions } from '../src/core/movements.js'
import { newDeviceDocument } from '../src/core/schema.js'
import * as partner from '../src/components/PartnerRecordSheet.jsx'

describe('generic plans and independent partner recording do not guess a gym',()=>{
  it('generic exported prompt strips fixed IDs and coordinates from the reference plan and choice list',()=>{
    const doc=newDeviceDocument()
    const legacy=doc.plans[0]
    legacy.days[2].moves[0].pointId='eq-29'
    const generic=buildPlanPrompt({document:doc,scheme:legacy,gymMode:'generic'})
    expect(generic).not.toContain('equipment:eq-16')
    expect(generic).not.toContain('"pointId"')
    expect(generic).toContain('器械臀桥') // reference preserves name only; not previous record identity.
    const mapped=buildPlanPrompt({document:doc,scheme:legacy})
    expect(mapped).toContain('equipment:eq-16')
    expect(mapped).toContain('"pointId":"eq-29"')
    expect(legacy.days[2].moves[0].pointId).toBe('eq-29')
  })
  it('generic imported plan does not attach a physical station or accept a forced station-only ID',()=>{
    const options=movementOptions([],{gymMode:'generic'})
    const body=JSON.stringify({moves:[{name:'平板杠铃卧推',id:'preset:bench-press',target:'3 组 × 10 次',pointId:'eq-29'}]})
    const out=parsePlanText(body,{existingMovements:options,gymMode:'generic'})
    expect(out.error).toBeUndefined()
    expect(out.days[1].moves[0].pointId).toBeUndefined()
    const mapped=parsePlanText(body,{existingMovements:movementOptions([])})
    expect(mapped.days[1].moves[0].pointId).toBe('eq-29')
    const bad=JSON.stringify({moves:[{name:'器械臀桥',id:'equipment:eq-16'}]})
    expect(parsePlanText(bad,{existingMovements:options,gymMode:'generic'}).error).toContain('不应绑定固定器械')
  })
  it('remote fresh movement uses a generic catalog and neutral station, never the helper gym',()=>{
    expect(partner.standalonePartnerMovement?.('preset:bench-press')).toMatchObject({
      movementId:'preset:bench-press',equipmentId:'',weight:'',reps:'',note:''
    })
    expect(partner.standalonePartnerMovement?.('equipment:eq-16')).toBeNull()
  })
  it('target shortcut drops station but exact previously sent pending payload retains original station data',()=>{
    const source={movementId:'preset:bench-press',equipmentId:'eq-29',day:'2026-12-25'}
    const hint=partner.partnerMovementContext(source,'2026-12-25')
    expect(hint.equipmentId).toBe('')
    const payload={...hint,equipmentId:'eq-29',mode:'total',weight:20,reps:10,perSide:false,note:''}
    expect(partner.partnerInitialDraft({pending:{payload}},null,'2026-12-25')).toMatchObject(payload)
  })
})
