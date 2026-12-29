import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSyncWakeups } from '../src/core/syncWakeups.js'
import { createSyncRunner, syncOnce } from '../src/core/cloudSync.js'
import { emptyDocument } from '../src/core/schema.js'

const T0='2026-12-29T10:00:00.000Z'
const T1='2026-12-29T11:00:00.000Z'
const stamp=Date.parse(T1)
const document=()=>({...emptyDocument(), profiles:[{id:'p',name:'合成甲'}]})
const record={id:'new-set',profileId:'p',day:'2026-12-29',movementId:'preset:leg-press',movementName:'倒蹬',mode:'total',weight:20,reps:12,createdAt:T1,updatedAt:T1}
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers()})

describe('foreground shared sync',()=>{
  it('an idle receiving device downloads a new remote set without manual intervention', async()=>{
    let rows=[], busy=false, now=0, visible=true
    const current={config:{endpoint:'https://synthetic.invalid',anonKey:'fixture',roomKey:'test',cursor:7,lastPushAt:T0,stamps:{}},document:document(),active:true,epoch:0}
    const fetchImpl=vi.fn(async(url,options)=>{
      const {p_rev}=JSON.parse(options.body)
      if(!url.endsWith('_pull'))throw new Error('unexpected write')
      return {ok:true,json:async()=>structuredClone(rows.filter(r=>r.rev>p_rev))}
    })
    let wakeups
    const request=createSyncRunner({snapshot:()=>({...current}),run:before=>syncOnce({...before.config,document:before.document,fetchImpl}),onStart:()=>{busy=true},
      apply:result=>{current.config={...current.config,...result.progress};current.document=result.document;wakeups.succeeded()},
      onError:error=>wakeups.failed(error),onFinish:()=>{busy=false}})
    wakeups=createSyncWakeups({enabled:()=>Boolean(current.config.roomKey),available:()=>visible,busy:()=>busy,request,now:()=>now})
    await wakeups.requestNow()
    expect(current.document.sets).toEqual([])
    rows=[{kind:'set',item_id:record.id,payload:record,deleted:false,updated_at:T1,rev:8}]
    now=10000
    await wakeups.poll?.()
    expect(current.document.sets).toEqual([record])
    expect(current.config.cursor).toBe(8)
    now=20000
    await wakeups.poll?.()
    expect(current.document.sets).toEqual([record])
    visible=false;now=30000
    const count=fetchImpl.mock.calls.length
    await wakeups.poll?.()
    expect(fetchImpl).toHaveBeenCalledTimes(count)
    visible=true;current.config.roomKey='';now=40000
    await wakeups.poll?.()
    expect(fetchImpl).toHaveBeenCalledTimes(count)
  })

  it('does not queue periodic requests while busy or before the successful-sync cooldown',async()=>{
    let now=0,busy=false
    const request=vi.fn()
    const wakeups=createSyncWakeups({enabled:()=>true,available:()=>true,busy:()=>busy,request,now:()=>now})
    wakeups.succeeded()
    now=1000;await wakeups.poll?.();expect(request).not.toHaveBeenCalled()
    busy=true;now=10000;await wakeups.poll?.();expect(request).not.toHaveBeenCalled()
    busy=false;await wakeups.poll?.();expect(request).toHaveBeenCalledTimes(1)
  })
  it('after bounded transient retries, automatically tries again at a slow interval',async()=>{
    vi.useFakeTimers()
    let now=0
    const request=vi.fn()
    const wakeups=createSyncWakeups({enabled:()=>true,available:()=>true,request,now:()=>now})
    const error=Object.assign(new Error('temporary network error'),{syncRetryable:true})
    for(const delay of [2000,8000,30000]){
      wakeups.failed(error)
      now+=delay
      await vi.advanceTimersByTimeAsync(delay)
    }
    wakeups.failed(error)
    expect(request).toHaveBeenCalledTimes(3)
    now+=179000
    await wakeups.poll?.();expect(request).toHaveBeenCalledTimes(3)
    now+=1000
    await wakeups.poll?.();expect(request).toHaveBeenCalledTimes(4)
  })
  it('a permanent failure blocks automatic polling; an explicit network wake still retries',async()=>{
    vi.useFakeTimers()
    const request=vi.fn(),wakeups=createSyncWakeups({enabled:()=>true,available:()=>true,request,now:()=>stamp})
    wakeups.failed(new Error('permission denied'))
    await wakeups.poll?.()
    expect(request).not.toHaveBeenCalled()
    wakeups.wake(true)
    expect(request).toHaveBeenCalledTimes(1)
  })
})
