import { afterEach, describe, expect, it, vi } from 'vitest'
import { isNewer, syncOnce } from '../src/core/cloudSync.js'
import { emptyDocument } from '../src/core/schema.js'

const T0 = '2026-12-23T19:00:00.000Z'
const T1 = '2026-12-24T19:00:00.000Z'
const T2 = '2026-12-25T19:00:00.000Z'
const instant = t => { vi.useFakeTimers({toFake:['Date']}); vi.setSystemTime(Date.parse(t)) }
afterEach(() => vi.useRealTimers())
const record = (id, reps, t=T1) => ({ id, profileId: 'p', reps, updatedAt: t })
const initial = () => {
  const document = emptyDocument(); document.profiles.push({ id:'p', name:'test' })
  return { document, endpoint:'https://invalid.example', anonKey:'test', roomKey:'test-room' }
}
// Only the local in-memory fetch function can run. No real hostname is resolved.
function room() {
  const rows = new Map(); let rev = 0, loseNext = false
  return { rows, loseNextResponse() { loseNext = true },
    async sync(state) {
      const res = await syncOnce({ ...state, fetchImpl: async (url, init) => {
        const b = JSON.parse(init.body); let data
        if (url.endsWith('/easy_lite_pull')) data=[...rows.values()].filter(r=>r.rev>b.p_rev).sort((a,b)=>a.rev-b.rev)
        else { let applied=0, kept=0
          for (const i of b.p_items) {
            const k=i.kind+':'+i.id; const old=rows.get(k)
            if (old && !isNewer(i.updatedAt,old.updated_at)) { kept++; continue }
            rows.set(k,{kind:i.kind,item_id:i.id,payload:i.payload,updated_at:i.updatedAt,deleted:i.deleted,rev:++rev}); applied++
          }
          if (loseNext) { loseNext = false; throw new Error('response lost after commit') }
          data={applied,kept}
        }
        return {ok:true,json:async()=>structuredClone(data)}
      } })
      return { ...state,...res.progress,document:res.document }
    } }
}

describe('independent synthetic convergence scenarios',()=>{
  it('preserves new plan-intent metadata across legacy shared-room sync without rewriting historical rows',async()=>{
    instant(T0);const cloud=room(), original=initial()
    const historical={...record('legacy',10,T0),mode:'total',weight:null,day:'2026-12-23'}
    original.document.sets=[historical]
    let a=await cloud.sync(original), b=await cloud.sync(initial())
    const planned={...record('planned',10,T1),movementId:'preset:bench-press',day:'2026-12-24',mode:'total',weight:20,planIntentVersion:1,planSlotId:JSON.stringify(['legacy-plan',4,'preset:bench-press'])}
    const free={...planned,id:'free',planSlotId:null,loadContext:'machine:测试器械'}
    instant(T1);a.document.sets.push(planned,free);cloud.loseNextResponse()
    await expect(cloud.sync(a)).rejects.toThrow('response lost')
    a=await cloud.sync(a);b=await cloud.sync(b)
    for(const device of [a,b])expect(device.document.sets).toEqual([historical,planned,free])
    expect(cloud.rows.get('set:legacy').payload).toEqual(historical)
    expect(cloud.rows.get('set:planned').payload).toEqual(planned)
    expect(cloud.rows.get('set:free').payload).toEqual(free)
  })
  it('same-millisecond edits: the already committed row wins on the second device',async()=>{
    instant(T0); const cloud=room(); let a=await cloud.sync(initial()), b=await cloud.sync(initial())
    instant(T1); a.document.sets=[record('s',5)]; b.document.sets=[record('s',9)]
    a=await cloud.sync(a); b=await cloud.sync(b); b=await cloud.sync(b)
    expect(b.document.sets[0].reps).toBe(cloud.rows.get('set:s').payload.reps)
  })
  it('same-millisecond edit versus committed delete cannot resurrect a local-only row',async()=>{
    instant(T0); const cloud=room(); const d=initial(); d.document.sets=[record('s',1,T0)]
    let a=await cloud.sync(d), b=await cloud.sync(initial())
    instant(T1); a.document.sets=[]; a.document._tombstones.s={kind:'set',deleted:true,updatedAt:T1}
    b.document.sets=[record('s',8)]
    a=await cloud.sync(a); b=await cloud.sync(b); b=await cloud.sync(b)
    expect(cloud.rows.get('set:s').deleted).toBe(true); expect(b.document.sets).toEqual([])
  })
  it('equal-time local delete yields to a previously committed edit; do not hide the record on one device',async()=>{
    instant(T0); const cloud=room(), d=initial(); d.document.sets=[record('s',1,T0)]
    let a=await cloud.sync(d), b=await cloud.sync(initial())
    instant(T1); a.document.sets=[record('s',8)]; b.document.sets=[]; b.document._tombstones.s={kind:'set',deleted:true,updatedAt:T1}
    a=await cloud.sync(a); b=await cloud.sync(b)
    expect(b.document.sets).toEqual([record('s',8)]); expect(b.document._tombstones.s).toBeUndefined()
  })
  it('a new offline row older than the wall-clock watermark still reaches another device when the clock rolls back',async()=>{
    instant(T2); const cloud=room(); let a=await cloud.sync(initial())
    instant(T0); a.document.sets=[record('newly-trained',5,T0)]
    a=await cloud.sync(a); const b=await cloud.sync(initial())
    expect(b.document.sets).toEqual([record('newly-trained',5,T0)])
  })
  it('retry after server committed but reply dropped does not duplicate a new set',async()=>{
    instant(T1); const cloud=room(), a=initial(); a.document.sets=[record('s',7)]; cloud.loseNextResponse()
    await expect(cloud.sync(a)).rejects.toThrow('response lost')
    const again=await cloud.sync(a)
    expect(again.document.sets).toEqual([record('s',7)]); expect(cloud.rows.size).toBe(2)
  })
})
