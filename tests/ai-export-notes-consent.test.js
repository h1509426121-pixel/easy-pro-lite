import { describe, expect, it } from 'vitest'
import { buildAiAnalysisSummary, buildAiExportJson, buildAiExportTables } from '../src/core/aiExport.js'

const profile = { id:'fixture-profile', name:'合成测试者' }, day = '2026-12-29'
const privateNote = '仅供本人查看的合成备注', city = '合成城市甲'
const opts = {
  profile, today:day, range:'30d',
  document:{ profiles:[profile], sets:[{ id:'set1', profileId:profile.id, day, movementId:'preset:bench-press',
    mode:'total', weight:45, reps:8, note:privateNote+'训练' }] },
  healthBundle:{
    recovery:[{ profileId:profile.id, day, energy:4, note:privateNote+'恢复' }],
    dayConfirmations:[{ profileId:profile.id, day, status:'已确认力量训练', note:privateNote+'确认' }],
    trainingPhases:[{ profileId:profile.id, startDay:day, endDay:day, city, note:privateNote+'阶段' }],
    records:[{ id:'sleep1', profileId:profile.id, kind:'sleep', day, normalizedValue:420, normalizedUnit:'min', meta:{ sourceInfo:{note:privateNote+'设备'} } }],
  }
}

describe('AI 导出中的私人备注授权', () => {
  it.each([
    ['默认匿名', {}],
    ['匿名优先于过期的备注选择', {anonymize:true,includeNotes:true}],
    ['显示训练人但未勾选备注', {anonymize:false,includeNotes:false}],
  ])('%s：JSON、原始分时和分表均不得夹带备注或拼接后的确认说明', (_, settings) => {
    const req = {...opts,...settings}
    const text = buildAiExportJson({...req,includeRaw:true})
    const result = JSON.parse(text)
    expect(text.includes(privateNote)).toBe(false)
    expect(JSON.stringify(buildAiExportTables(req)).includes(privateNote)).toBe(false)
    expect(buildAiAnalysisSummary(req).includes(privateNote)).toBe(false)
    if(settings.anonymize!==false) expect(text.includes(city)).toBe(false)
    expect(result.confirmedTrainingDays[0].classification).toBe('已确认力量训练')
    expect(result.trainingSets[0]).toMatchObject({weight:45,reps:8})
    if(settings.anonymize===false) {
      expect(result.profile.name).toBe(profile.name)
      expect(result.bodyTrends.note).toBeTruthy() // 方法说明不是私人备注
    }
  })
  it('显式实名并勾选后，按原格式保留备注，不修改本机记录', () => {
    const req = {...opts,anonymize:false,includeNotes:true}
    const before = JSON.stringify(opts)
    const data = JSON.parse(buildAiExportJson(req))
    expect(data.trainingSets[0].note).toBe(privateNote+'训练')
    expect(data.dailyRecovery[0].note).toBe(privateNote+'恢复')
    expect(data.confirmedTrainingDays[0].supportEvidence[0]).toContain(privateNote+'确认')
    expect(buildAiExportTables(req)['01_profile.json']).toContain(privateNote+'阶段')
    expect(JSON.stringify(opts)).toBe(before)
  })
})

describe('AI 导出中的体脂秤设备标识', () => {
  const devA='synthetic-scale-serial-A', devB='synthetic-scale-serial-B', publicModel='Scale S800'
  const weight=(d,device,model,value) => ({id:profile.id+':mi_scale:weight:'+device+':'+d,
    profileId:profile.id, kind:'weight', source:'mi_scale', day:d, sourceDeviceId:device, sourceDeviceModel:model,
    normalizedValue:value, normalizedUnit:'kg', granularity:'daily_summary'})
  const req={...opts,healthBundle:{records:[
    weight('2026-12-26',devA,'',70.5), weight('2026-12-27',devA,'',70.6), weight('2026-12-28',devB,publicModel,71.5),
    {id:'s1',profileId:profile.id,kind:'sleep',source:'mi_scale',day,sourceDeviceId:devA,normalizedValue:420,normalizedUnit:'min',meta:{sensor:{sourceDeviceId:devA,sourceDeviceModel:publicModel}}},
    {id:'hr1',profileId:profile.id,kind:'hrv',metricType:'SDNN',source:'mi_scale',day,sourceDeviceId:devA,normalizedValue:52,normalizedUnit:'ms'},
  ]}}
  it('匿名 JSON：设备键、行和参考值使用一致别名，不泄露含设备号的原始记录 ID；不丢型号、测量值和分组', () => {
    const before=JSON.stringify(req)
    const text=buildAiExportJson({...req,includeRaw:true})
    expect([devA,devB].filter(d=>text.includes(d))).toEqual([])
    const data=JSON.parse(text), alias=data.hrvRecords[0].sourceDeviceId
    expect(alias).toMatch(/^device-\d+$/)
    expect(data.healthBaselines.weight.series.map(p=>p.deviceId)).toEqual([alias,alias,expect.stringMatching(/^device-\d+$/)])
    expect(new Set(data.healthBaselines.weight.devices).size).toBe(2)
    expect(data.bodyTrends.devices).toEqual([alias,publicModel])
    expect(data.bodyTrends.perDeviceSeries[alias].map(x=>[x.measureDevice,x.weight])).toEqual([[alias,70.5],[alias,70.6]])
    expect(data.bodyTrends.perDeviceSeries[publicModel][0].weight).toBe(71.5)
    expect(data.bodyMeasurements[0].measureDevice).toBe(alias)
    expect(data.sleepRecords[0].meta.sensor).toEqual({sourceDeviceId:alias,sourceDeviceModel:publicModel})
    expect(data.bodyTrends.perDeviceSeries[alias][0].id).toBe(data.bodyMeasurements[0].id)
    expect(JSON.stringify(req)).toBe(before)
    expect(JSON.stringify(buildAiExportTables(req)).includes(devA)).toBe(false)
    expect(JSON.stringify(buildAiExportTables(req)).includes(devB)).toBe(false)
    expect(buildAiAnalysisSummary(req).includes(devA)).toBe(false)
  })
  it('数字设备号作对象键时也隐藏；型号恰似匿名编号时不覆盖其他分组', () => {
    const q={...req,healthBundle:{records:[weight('2026-12-26',9123456,'',70.5),weight('2026-12-27',devB,'device-1',71.5)]}}
    const exported=buildAiExportJson(q), data=JSON.parse(exported)
    expect(Object.keys(data.bodyTrends.perDeviceSeries)).not.toContain('9123456')
    expect(data.bodyTrends.devices).toHaveLength(2)
    expect(data.bodyTrends.perDeviceSeries['device-1'][0].weight).toBe(71.5)
    const alias=data.healthBaselines.weight.series[0].deviceId
    expect(data.bodyTrends.perDeviceSeries[alias][0].weight).toBe(70.5)
  })
  it('非匿名权重序列保留源设备号、设备型号与原始精度', () => {
    const data=JSON.parse(buildAiExportJson({...req,anonymize:false}))
    expect(data.healthBaselines.weight.series.map(p=>p.deviceId)).toEqual([devA,devA,devB])
    expect(data.bodyTrends.devices).toEqual([devA,publicModel])
    expect(data.bodyTrends.perDeviceSeries[devA][0]).toMatchObject({weight:70.5,measureDevice:devA,id:req.healthBundle.records[0].id})
  })
})
