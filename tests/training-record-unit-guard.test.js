import { expect, it } from 'vitest'
import { prefillFor, shortSet } from '../src/components/SetSheet.jsx'
const base={movementId:'preset:bench-press',mode:'plates',weight:112.75,reps:12,perSide:true}
it.each(['lb','jin'])('never inserts a %s number into a new kilogram input (aligned or same day)', unit=>{
 const last={...base,weightUnit:unit}
 for(const ref of [{aligned:last,today:[]},{today:[last]}])expect(prefillFor(ref,false)).toEqual({weight:'',reps:12})
 expect(prefillFor({aligned:base,today:[]},false)).toEqual({weight:112.75,reps:12})
})
it('compact ladder discloses an imported unit without relabelling the stored amount',()=>{
 expect(shortSet({...base,weightUnit:'lb'})).toContain('112.75 lb/侧')
 expect(shortSet({...base,weightUnit:'jin'})).toContain('112.75 斤/侧')
})
it('includes kg explicitly when a previous round also contains another unit',()=>{
 expect(shortSet(base,true)).toContain('112.75 kg/侧')
})
it('distinguishes a real user-chosen generic label from the missing-catalogue placeholder', async()=>{
 const {trainingRecordName}=await import('../src/components/trainingRecordPresentation.js')
 expect(trainingRecordName('custom:row',[],'私人训练甲')).toBe('私人训练甲')
 expect(trainingRecordName('custom:row',[{id:'custom:row',name:'自定义动作'}],'旧名称')).toBe('自定义动作')
})
