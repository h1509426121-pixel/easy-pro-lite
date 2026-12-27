import { describe, expect, it } from 'vitest'
import { commonTrainingSessionEnabled, uniqueOpenedPlanSlot } from '../src/core/friendTrialSession.js'
import { eligiblePlanSetup } from '../src/core/navigation.js'
import { planSlotId } from '../src/core/plans.js'
import { cloneTemplateDays } from '../src/data/planTemplates.js'

const legacy={id:'he',name:'何',planSetupEligible:true}
const generic={id:'friend',name:'朋友',gymMode:'generic',planSetupEligible:true}
const blank=profile=>({profiles:[profile],plans:[{id:'plan',profileId:profile.id,entryType:'planScheme',active:true,source:'blank',days:cloneTemplateDays('blank')}]})
describe('training entry does not depend on account or map identity',()=>{
  it('shares optional local workout features while remote partner authorization remains separate',()=>{
    expect(commonTrainingSessionEnabled(true,legacy,false)).toBe(true)
    expect(commonTrainingSessionEnabled(true,generic,false)).toBe(true)
    expect(commonTrainingSessionEnabled(true,generic,true)).toBe(false)
    expect(commonTrainingSessionEnabled(false,legacy,false)).toBe(false)
    expect(commonTrainingSessionEnabled(true,null,false)).toBe(false)
  })
  it('only explicit blank-plan setup is real, regardless of profile map type',()=>{
    expect(eligiblePlanSetup(blank(legacy),legacy)).toBe(true)
    expect(eligiblePlanSetup(blank(generic),generic)).toBe(true)
    expect(eligiblePlanSetup(blank({...legacy,planSetupEligible:false}),{...legacy,planSetupEligible:false})).toBe(false)
  })
  it('only supplies a unique current-day task if entry did not already carry a slot',()=>{
    const slot='["plan",7,"preset:bench-press"]'
    expect(uniqueOpenedPlanSlot({day:'2026-12-27'},'2026-12-27',[{slotId:slot}])).toEqual({planSlotId:slot})
    expect(uniqueOpenedPlanSlot({day:'2026-12-27',planSlotId:null},'2026-12-27',[{slotId:slot}])).toEqual({})
    expect(uniqueOpenedPlanSlot({day:'2026-12-27',editId:'old'},'2026-12-27',[{slotId:slot}])).toEqual({})
    expect(uniqueOpenedPlanSlot({day:'2026-12-26'},'2026-12-27',[{slotId:slot}])).toEqual({})
    expect(uniqueOpenedPlanSlot({day:'2026-12-27'},'2026-12-27',[{slotId:slot},{slotId:'other'}])).toEqual({})
  })
})
