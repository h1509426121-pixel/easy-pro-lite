import { describe, expect, it } from 'vitest'
import { syncOnce } from '../src/core/cloudSync.js'
import { emptyDocument } from '../src/core/schema.js'
const doc=emptyDocument(); doc.profiles=[{id:'p',name:'test'}]
const okRow={kind:'set',item_id:'s',payload:{id:'s',profileId:'p',reps:5},deleted:false,updated_at:'legacy',rev:5}
const sync = (batch,ack,calls) => syncOnce({endpoint:'https://dummy.invalid', anonKey:'x',roomKey:'test-room',document:doc,cursor:4,
  fetchImpl: async url => { const pull=url.endsWith('_pull');calls.push(pull?'pull':'push'); return {ok:true,json:async()=>structuredClone(pull?batch:ack)} }
})
describe('never acknowledge a partially interpreted sync',()=>{
  it.each([
    ['null',null],['empty',{}],['array',[]],['no accounting',{applied:0,kept:0}],
    ['missing field',{applied:1}],['non-numeric',{applied:'1',kept:0}],['negative',{applied:-1,kept:2}],
    ['claims more rows than were sent',{applied:2,kept:0}],
  ])('rejects %s push acknowledgement; same original progress can retry',async(_label,ack)=>{
    const calls=[]; await expect(sync([],ack,calls)).rejects.toThrow(/确认/);expect(calls).toEqual(['pull','push'])
    const retried=await sync([],{applied:0,kept:1},[]);expect(retried.progress.cursor).toBe(4)
  })
  it.each([
    ['null',null],['mismatched id',{...okRow,payload:{id:'wrong'}}],['missing content',{...okRow,payload:null}],
    ['string deletion flag',{...okRow,deleted:'false'}],['contradictory delete',{...okRow,deleted:true}],
    ['missing stamp',{...okRow,updated_at:null}],['empty item id',{...okRow,item_id:''}],['duplicate revision',{...okRow,rev:5}],
    ['unsafe revision',{...okRow,rev:'9007199254740993'}],
  ])('rejects %s pull row before upload or cursor advance; corrected page can retry',async(_label,bad)=>{
    const calls=[];const rows=[okRow,bad===null?null:{...bad,rev:_label.includes('revision')?bad.rev:6}];
    await expect(sync(rows,{applied:2,kept:0},calls)).rejects.toThrow(/返回|游标/);expect(calls).toEqual(['pull'])
    const retried=await sync([okRow],{applied:1,kept:1},[])
    expect(retried.progress.cursor).toBe(5);expect(retried.document.sets).toEqual([okRow.payload])
    expect(doc.sets).toEqual([])
  })
})
