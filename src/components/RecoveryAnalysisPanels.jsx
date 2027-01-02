// Presentation entry points migrated from the former recovery professional
// data list. Local measurements remain owned by their original profile.
// All numbers and recommendations come from the existing analytics engines.
import { startTransition, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../state/StoreContext.jsx'
import { localDate } from '../core/date.js'
import { hasProfileHistoricalInputs, loadProfileAnalysisBundle, saveDayConfirmation } from '../core/healthStore.js'
import { buildHealthBaselines } from '../core/healthDataSchema.js'
import { analyzeBodyTrends, analyzeMuscleRecovery, analyzeStrengthProgress, targetStrengthGap, buildDataQualityReport } from '../core/analyticsEngine.js'
import { buildHistoricalDaySummaries } from '../core/historicalEstimator.js'
import { generateTrainingAdvice } from '../core/trainingAdvice.js'
import { groupTrainingSessions, summarizeTrainingTime } from '../core/trainingSessionTiming.js'
import { canonicalMovementId } from '../core/movements.js'
import { equipmentContextKey } from '../core/loadContext.js'
import { normalizeWeightUnit } from '../core/trainingMetricsMeta.js'
import Icon from './Icon.jsx'
import { displayNumber, strengthBestText, recoveryTrendRows } from './recordPresentation.js'
import './recovery-analysis-panels.css'

function usePrivateAnalysis(mode,enabled=true) {
  const { document, profile } = useStore()
  const owner = useRef(profile.id)
  owner.current = profile.id
  const [snapshot,setSnapshot] = useState(null)
  const request = useRef(0)
  const mounted = useRef(false)
  const today = localDate()
  useEffect(() => {
    if(!enabled)return
    mounted.current = true
    const profileId = profile.id
    const token = ++request.current
    loadProfileAnalysisBundle(profileId,mode).then(bundle => {
      if (mounted.current && request.current===token && owner.current === profileId) startTransition(()=>setSnapshot({profileId,bundle}))
    }).catch(() => {
      if (mounted.current && request.current===token && owner.current === profileId) startTransition(()=>setSnapshot({profileId,bundle:null}))
    })
    return () => { mounted.current = false; ++request.current }
  }, [profile.id,mode,enabled])
  const bundle = snapshot?.profileId === profile.id ? snapshot.bundle : null
  const records = useMemo(() => (bundle?.records || []).filter(r=>r?.profileId===profile.id),[bundle?.records,profile.id])
  const sets = useMemo(() => (document.sets || []).filter(s=>s?.profileId===profile.id && s.day<=today),[document.sets,profile.id,today])
  const sports = useMemo(() => (document.sports || []).filter(s=>s?.profileId===profile.id && s.day<=today),[document.sports,profile.id,today])
  const refresh = async () => {
    const profileId = profile.id
    if (owner.current!==profileId || !mounted.current) return
    const token = ++request.current
    const bundle = await loadProfileAnalysisBundle(profileId,mode)
    if (mounted.current && request.current===token && owner.current===profileId) startTransition(()=>setSnapshot({profileId,bundle}))
  }
  return {document,profile,owner,bundle,records,sets,sports,today,refresh,loaded:snapshot?.profileId===profile.id}
}

// Keep the stream's original unit and context, not just the display name.
export function streamForRecordedSet(streams, set) {
  if (!set) return null
  return streams.find(s=>s.movementId===canonicalMovementId(set.movementId)
    && equipmentContextKey(s)===equipmentContextKey(set)
    && s.mode===(set.mode || '')
    && Boolean(s.perSide)===Boolean(set.perSide)
    && s.unit===(normalizeWeightUnit(set.weightUnit)||'kg')) || null
}

function StatRow({label,value}) {
  return <div className="analysis-stat"><dt>{label}</dt><dd>{value}</dd></div>
}

export function HistoricalDayPanel() {
  const {profile}=useStore()
  return <ProfileHistoryAnalysis key={profile.id}/>
}
function ProfileHistoryAnalysis() {
  const [requested,setRequested]=useState(false)
  const [opened,setOpened]=useState({})
  const analysis=usePrivateAnalysis('history',requested)
  const {profile,owner,bundle,records,sets,sports,today,refresh,loaded}=analysis
  const [available,setAvailable]=useState(false)
  useEffect(()=>{
    let live=true
    hasProfileHistoricalInputs(profile.id).then(value=>{if(live)setAvailable(value)}).catch(()=>{if(live)setAvailable(true)})
    return()=>{live=false}
  },[profile.id])
  const toggle=kind=>event=>{
    const open=event.currentTarget.open
    setOpened(prev=>({...prev,[kind]:open}))
    if(open)setRequested(true)
  }
  const [pending,setPending] = useState(null)
  const pendingOwners = useRef(new Set())
  const [error,setError] = useState(null)
  const [expanded,setExpanded] = useState('')
  const historical = useMemo(()=>loaded?buildHistoricalDaySummaries({
    sets,sports,healthRecords:records,profileId:profile.id,today,
    dayConfirmations:bundle?.dayConfirmations || [],trainingPhases:bundle?.trainingPhases || [],
    sessionOverrides:bundle?.sessionOverrides,
  }):null,[loaded,sets,sports,records,profile.id,today,bundle?.dayConfirmations,bundle?.trainingPhases,bundle?.sessionOverrides])
  const quality = useMemo(()=>loaded?buildDataQualityReport(sets,{
    profileId:profile.id,today,healthRecords:records,recoveryCount:bundle?.recovery?.length || 0,estimatedDays:historical?.days
  }):null,[loaded,sets,profile.id,today,records,bundle?.recovery?.length,historical?.days])
  const sessions = useMemo(()=>loaded?groupTrainingSessions(sets,{profileId:profile.id,sessionOverrides:bundle?.sessionOverrides}):[],[loaded,sets,profile.id,bundle?.sessionOverrides])
  const timeSummary = useMemo(()=>loaded?summarizeTrainingTime(sessions,{today}):{},[loaded,sessions,today])
  const candidates = (historical?.days||[]).filter(d=>d.candidateStrengthTraining || d.manualConfirmation).reverse()
  const totals = historical?.totals||{}
  const confirmed = totals.manualConfirmedStrengthDays
  const recorded = totals.recordedStrengthDays
  const flags = [
    ['力量训练',recorded+confirmed],['纯有氧',totals.cardioOnlyDays],
    ['待确认',totals.strongCandidateDays+totals.weakCandidateDays],
    ['无法判断',totals.unknownDays+totals.insufficientDays],['步行',totals.walkingDays],['休息',totals.restDays],
  ].filter(([,n])=>n>0)
  const unverified = quality?quality.incompleteSets+quality.excludedSets:0
  const suggestions = (quality?.suggestions||[]).filter(msg=>!/余力\(RIR\)/.test(msg)).map(msg=>
    msg.startsWith('尚未确认杠铃杆重') ? '起始重量未确认，不擅自估算杆重。' : msg)
  const hasDetails = Number.isFinite(timeSummary.avgSpanMinutes) || unverified>0 || suggestions.length>0
  // Do not show a second historical-day count when ordinary logged history is
  // all that exists. The current month calendar already gives the direct count.
  const nonStrength = flags.some(([label])=>label!=='力量训练')
  const hasDayAnalysis = candidates.length>0 || nonStrength || records.some(r=>r.kind==='workout')
  const confirmDay = async (day,status) => {
    const profileId = profile.id
    if (owner.current!==profileId || pendingOwners.current.has(profileId)) return
    pendingOwners.current.add(profileId)
    setPending({profileId,day})
    setError(null)
    let saved = false
    try {
      await saveDayConfirmation(profileId, day, {status,source:'user_confirmed'})
      saved = true
      if (owner.current===profileId) await refresh()
    } catch {
      if (owner.current===profileId) setError({profileId,message:saved?'已保存，刷新失败，请重开训练历史。':'保存失败，请重试。'})
    } finally {
      pendingOwners.current.delete(profileId)
      setPending(prev=>prev?.profileId===profileId && prev.day===day ? null : prev)
    }
  }
  const showDays=available||sports.length>0||hasDayAnalysis||opened.days
  const showStats=sets.length>0||available||hasDetails||opened.stats
  if (!showDays && !showStats) return null
  return <section className="analysis-panel" aria-label="历史分析">
    {showDays && <details className="more" onToggle={toggle('days')}>
      <summary>历史训练日{candidates.some(d=>d.candidateStrengthTraining) && <span className="t-cap">{totals.strongCandidateDays+totals.weakCandidateDays} 天待确认</span>}<Icon name="chevronDown" size={14}/></summary>
      {opened.days&&!loaded&&<p className="t-cap" role="status">正在分析</p>}
      {opened.days&&loaded&&!bundle&&<p className="t-cap" role="status">健康记录读取失败，仅显示训练记录。</p>}
      {opened.days&&loaded&&!hasDayAnalysis&&<p className="t-cap">暂无其他训练日信息</p>}
      {opened.days&&loaded&&<><dl className="analysis-stats">{flags.map(([label,n])=><StatRow key={label} label={label} value={n+' 天'}/>)}</dl>
      {confirmed>0 && <p className="t-cap">力量训练中 {confirmed} 天由本人确认。</p>}
      {(expanded===profile.id ? candidates : candidates.slice(0,8)).map(d=><div className="analysis-candidate" key={d.day}>
        <div className="analysis-stat"><span>{d.day}</span><span className="t-sub">{d.classification}</span></div>
        {d.manualConfirmation ? (d.manualConfirmation.note && <p className="t-cap">{d.manualConfirmation.note}</p>)
          : (d.supportEvidence[0] || d.conflictEvidence[0]) && <p className="t-cap">{d.supportEvidence[0] || d.conflictEvidence[0]}</p>}
        <div className="analysis-actions">
          {!d.manualConfirmation ? <>
            <button type="button" className="text-btn" disabled={pending?.profileId===profile.id} onClick={()=>confirmDay(d.day,'已确认力量训练')}>确认为训练</button>
            <button type="button" className="text-btn" disabled={pending?.profileId===profile.id} onClick={()=>confirmDay(d.day,'已确认休息')}>休息</button>
          </> : <button type="button" className="text-btn" disabled={pending?.profileId===profile.id} onClick={()=>confirmDay(d.day,'')}>撤销</button>}
        </div>
      </div>)}
      {candidates.length>8 && <button type="button" className="text-btn analysis-more-days" onClick={()=>setExpanded(expanded===profile.id?'':profile.id)}>{expanded===profile.id?'收起较早记录':'查看较早记录'}</button>}
      {error?.profileId===profile.id && <p className="error" role="alert">{error.message}</p>}</>}
    </details>}
    {showStats && <details className="more" onToggle={toggle('stats')}>
      <summary>训练统计<Icon name="chevronDown" size={14}/></summary>
      {opened.stats&&!loaded&&<p className="t-cap" role="status">正在分析</p>}
      {opened.stats&&loaded&&!bundle&&<p className="t-cap" role="status">健康记录读取失败，仅显示训练记录。</p>}
      {opened.stats&&loaded&&!hasDetails&&<p className="t-cap">暂无更多统计</p>}
      {opened.stats&&loaded&&<>{Number.isFinite(timeSummary.avgSpanMinutes) && <p className="t-sub">平均首末组间隔 {timeSummary.avgSpanMinutes} 分钟，非精确训练时长。</p>}
      {unverified>0 && <p className="t-cap">{unverified} 组信息不全或待核对。</p>}
      {suggestions.map(msg=><p className="t-cap" key={msg}>{msg}</p>)}</>}
    </details>}
  </section>
}

export function StrengthPerformancePanel({set,recoveryEntry=false}) {
  const {document,profile,bundle,records,sets,today}=usePrivateAnalysis('strength')
  const streams = useMemo(()=>analyzeStrengthProgress(recoveryEntry&&set?recoveryTrendRows(sets,set):sets,{
    profileId:profile.id,today,bodyStats:document.bodyStats,healthRecords:records,
    sessionOverrides:bundle?.sessionOverrides,movementMuscleOverrides:bundle?.movementMuscles,
  }),[sets,profile.id,today,document.bodyStats,records,bundle?.sessionOverrides,bundle?.movementMuscles,recoveryEntry,set])
  const stream = streamForRecordedSet(streams,set)
  const advice = useMemo(()=>{
    if (!stream || !bundle) return null
    const baselines=buildHealthBaselines(records,{profileId:profile.id,today,days:28})
    const recovery=analyzeMuscleRecovery(sets,{
      profileId:profile.id,today,sessionOverrides:bundle.sessionOverrides,dailyRecovery:bundle.recovery || [],
      overrides:bundle.movementMuscles,healthSummary:{
        hrvByType:baselines.hrvByType,sleepDeltaMinutes:baselines.sleepDeltaMinutes,
        rhrDeltaBpm:baselines.restingHeartRate?.delta7VsBaseline ?? null,
      },
    })
    // The original rules are unchanged; run only for the selected comparable
    // stream so identical action names on another machine cannot inherit it.
    return generateTrainingAdvice({strengthProgress:[stream],recoveryAnalysis:recovery,healthBaselines:baselines})
      .items.find(i=>i.target===(stream.movementName || stream.movementId) && i.timeWindow!=='近 7 天及今日状态')
  },[stream,bundle,records,profile.id,today,sets])
  if (!stream) return null
  const estimate=stream.bestE1RM
  const estimateUnit = stream.mode==='dumbbell' ? ' kg/只' : ' kg'
  const estimateLabel = stream.mode==='plates' ? '估算 1RM（换算）' : '估算 1RM'
  const confidence = estimate && (estimate.confidence==='high' ? '可信度较高' : estimate.confidence==='medium' ? '仅供参考' : '参考有限')
  const target=Number.isFinite(bundle?.goals?.benchTargetKg) && stream.movementId==='preset:bench-press'
    ? targetStrengthGap([stream],{movementId:stream.movementId,targetKg:bundle.goals.benchTargetKg}) : null
  return <section className="analysis-panel" aria-label="训练表现">
    <dl className="analysis-stats">
      <StatRow label="最佳表现" value={strengthBestText(stream)} />
      {estimate && <StatRow label={estimateLabel} value={displayNumber(estimate.epley)+estimateUnit}/>}
      <StatRow label="近期趋势" value={stream.trend}/>
      {advice && advice.type!=='暂不提供建议' && <StatRow label="下次建议" value={advice.type}/>}
    </dl>
    {target?.status==='available' && <details className="more"><summary>卧推目标 {target.targetKg} kg<Icon name="chevronDown" size={14}/></summary>
      <p className="t-sub">实测最佳差 {displayNumber(target.gapActualKg)} kg{target.gapE1RMKg!==null && (' · 估算1RM差 '+displayNumber(target.gapE1RMKg)+' kg')}</p>
    </details>}
    {estimate && <details className="more strength-formulas">
      <summary>估算依据<span className="t-cap">{confidence}</span><Icon name="chevronDown" size={14}/></summary>
      <p className="t-cap">Epley {displayNumber(estimate.epley)}{estimateUnit} · Brzycki {estimate.brzycki==null ? '—' : displayNumber(estimate.brzycki)+estimateUnit}</p>
      <p className="t-cap">{stream.mode==='plates' ? '按已核实的起始重量与挂片换算，非实测，仅同条件比较。' : '估算非实测，仅同条件比较。'}</p>
    </details>}
    {advice && advice.type!=='暂不提供建议' && <details className="more"><summary>建议依据<Icon name="chevronDown" size={14}/></summary>
      <p className="t-sub">{advice.reason}</p><p className="t-cap">{advice.verifyNext}</p><p className="t-cap">{advice.uncertainty}</p>
    </details>}
  </section>
}

export function BodyAnalysisPanel() {
  const {document,profile,bundle,records,today}=usePrivateAnalysis('body')
  const body=useMemo(()=>analyzeBodyTrends(document.bodyStats || [],{
    profileId:profile.id,today,healthRecords:records,goals:bundle?.goals,
  }),[document.bodyStats,profile.id,today,records,bundle?.goals])
  const manual=useMemo(()=>(document.bodyStats||[]).filter(r=>r.profileId===profile.id && r.day<=today),[document.bodyStats,profile.id,today])
  // The existing manual metric chart remains the primary source. Expose
  // the former recovery summary's unified measurements only if they add
  // a new source/value or a derived metric not already visible.
  const weightInManual=manual.some(r=>r.day===body.latestWeightDay && r.weight===body.latestWeightKg)
  const latestManual=key=>[...manual].filter(r=>Number.isFinite(r[key])).sort((a,b)=>b.day.localeCompare(a.day))[0]?.[key]
  const hasImport=records.some(r=>['weight','body_comp'].includes(r.kind))
  const metrics = [
    [!weightInManual && '最新体重',body.latestWeightKg,' kg'],
    ['BMI',body.bmi,''],
    ['去脂体重',body.leanBodyMassKg,' kg'],
    [hasImport && latestManual('bodyFat')!==body.latestBodyFatPct && '体脂率',body.latestBodyFatPct,' %'],
    [hasImport && latestManual('skeletalMuscle')!==body.latestSkeletalMuscleKg && '骨骼肌量',body.latestSkeletalMuscleKg,' kg'],
    ['全身肌肉量',body.latestMuscleMassKg,' kg'],
    ['骨量',body.latestBoneMassKg,' kg'],
    [hasImport && latestManual('bodyWater')!==body.latestBodyWaterPct && '身体水分',body.latestBodyWaterPct,' %'],
    [hasImport && latestManual('bmr')!==body.latestBmr && '基础代谢',body.latestBmr,' kcal'],
    [hasImport && latestManual('visceralFat')!==body.latestVisceralFat && '内脏脂肪等级',body.latestVisceralFat,' 级'],
    [hasImport && latestManual('fatMass')!==body.fatMassKg && '脂肪重量',body.fatMassKg,' kg'],
  ].filter(([label,value])=>label && Number.isFinite(value))
  if (!metrics.length && !body.deviceSwitched && !(body.anomalyCount>0)) return null
  return <section className="analysis-panel" aria-label="综合身体指标">
    <h3 className="t-head">综合身体指标</h3>
    <dl className="analysis-stats">
      {metrics.map(([label,value,unit])=><StatRow key={label} label={label} value={displayNumber(value)+unit}/>)}
    </dl>
    {hasImport && <p className="t-cap">含导入的健康记录{body.latestWeightDay && ' · 最新体重日期 '+body.latestWeightDay}</p>}
    {body.deviceSwitched && <p className="t-cap">不同设备的趋势分别统计。</p>}
    {body.anomalyCount>0 && <p className="t-cap">有 {body.anomalyCount} 条异常数据未计入趋势。</p>}
  </section>
}
