import { describe, it, expect, vi } from 'vitest'
import { createExperienceTransport } from '../src/core/experienceTransport.js'
const id='7c642076-d13b-4e46-8d36-9680b4aa0001'
const config={endpoint:'https://example.supabase.co',key:'sb_publishable_test',version:'1.0.53',uuid:()=>id,timeoutMs:20}
const accepted=()=>({ok:true,status:201})
describe('experience reporting transport',()=>{
  it('sends only explicit feedback fields and no credentials or training context',async()=>{
    const fetch=vi.fn(async()=>accepted());const api=createExperienceTransport({...config,fetch})
    expect(await api.sendFeedback({category:'issue',message:' 保存按钮有点慢 ',profileId:'private',weight:50})).toBe(true)
    const [url,opts]=fetch.mock.calls[0];expect(url).toBe('https://example.supabase.co/rest/v1/easy_lite_feedback')
    expect(JSON.parse(opts.body)).toEqual({report_id:id,app_version:'1.0.53',category:'issue',message:'保存按钮有点慢'})
    expect(opts.credentials).toBe('omit');expect(opts.redirect).toBe('error');expect(opts.headers.Prefer).toBe('return=minimal');expect(opts.referrerPolicy).toBe('no-referrer');expect(opts.headers.Authorization).toBeUndefined()
  })
  it('does not submit empty or invalid feedback', async()=>{
    const fetch=vi.fn();const api=createExperienceTransport({...config,fetch});await expect(api.sendFeedback({category:'bad',message:'x'})).rejects.toThrow();await expect(api.sendFeedback({category:'issue',message:' '})).rejects.toThrow();expect(fetch).not.toHaveBeenCalled()
  })
  it('reuses an immutable report ID after an unknown acknowledgment',async()=>{
    let count=0;const uuid=()=>`7c642076-d13b-4e46-8d36-9680b4aa000${++count}`
    const fetch=vi.fn().mockRejectedValueOnce(new Error('sensitive URL')).mockResolvedValueOnce({ok:false,status:409,json:async()=>({code:'23505'})}).mockResolvedValueOnce(accepted());const api=createExperienceTransport({...config,uuid,fetch})
    const input={category:'suggestion',message:'测试'};await expect(api.sendFeedback(input)).rejects.toThrow('暂未确认');expect(await api.sendFeedback(input)).toBe(true);await api.sendFeedback(input)
    expect(fetch.mock.calls.map(([,o])=>JSON.parse(o.body).report_id)).toEqual([id,id,'7c642076-d13b-4e46-8d36-9680b4aa0002'])
  })
  it('requires whitelisted valid weekly counts and excludes user fields',async()=>{
    const fetch=vi.fn(async()=>accepted());const api=createExperienceTransport({...config,fetch});const report={report_id:id,app_version:'1.0.52',week_start:'2026-12-21',metrics:{set_save_ok:3},profileId:'no'}
    expect(await api.sendUsageReport(report)).toBe(true);expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({report_id:id,app_version:'1.0.52',week_start:'2026-12-21',metrics:{set_save_ok:3}})
    expect(await api.sendUsageReport({...report,metrics:{note:'private'}})).toBe(false);expect(await api.sendUsageReport({...report,week_start:'2026-12-22'})).toBe(false);expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('honors cancellation and bounded timeout without raw errors', async()=>{
    const fetch=vi.fn(()=>new Promise(()=>{}));const api=createExperienceTransport({...config,fetch});const c=new AbortController();c.abort();expect(await api.sendUsageReport({report_id:id,app_version:'1.0.52',week_start:'2026-12-21',metrics:{set_save_ok:3}},{signal:c.signal})).toBe(false);expect(fetch).not.toHaveBeenCalled();await expect(api.sendFeedback({category:'other',message:'hello'})).rejects.toThrow('暂未确认')
  })
})
