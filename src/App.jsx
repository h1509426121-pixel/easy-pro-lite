import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react'

import BodySheet from './components/BodySheet.jsx'
import Chrome from './components/Chrome.jsx'
import {recordingTargets,resolveRecordingTarget} from './core/stage2RecordingTarget.js'
import { FRIEND_PRODUCT_STAGE1_ENABLED } from './core/friendTrialPhase.js'
import RecordingTargetSelector from './components/RecordingTargetSelector.jsx'
import BuddyTargetWorkspace from './components/BuddyTargetWorkspace.jsx'
import TrainingBuddySelector, {TRAINING_BUDDY_SELECTOR_LAYER} from './components/TrainingBuddySelector.jsx'
import PartnerRecordSheet, { isRecordBuddy, singleRecordBuddy, partnerAlternationContext, partnerRecordSession } from './components/PartnerRecordSheet.jsx'
import { buddyDisplayLabel } from './core/buddyDisplay.js'
import RecoveryExport, { ReadableBackupButton, RecoveryHistoryButton } from './components/RecoveryExport.jsx'
import MapErrorBoundary from './components/MapErrorBoundary.jsx'
import DataSheets from './components/DataSheets.jsx'
import DateSheet from './components/DateSheet.jsx'
import PickerSheet from './components/PickerSheet.jsx'
import PlanImportSheet from './components/PlanImportSheet.jsx'
import ReplaceSheet from './components/ReplaceSheet.jsx'
import SetSheet from './components/SetSheet.jsx'
import SportSheet from './components/SportSheet.jsx'
import { showToast } from './components/toast.js'
import { replacementChoice } from './core/equipment.js'
import { canonicalMovementId, movementName, trainingMovementKey } from './core/movements.js'
import { mapPlanReplacementAllowed, dayDecisionProjection } from './core/dayPlanState.js'
import { sameEntry } from './core/entryDraft.js'
import { formalInboxPaused } from './core/formalPartnerTransport.js'
import { createTrainingFeedback, trainingHaptic } from './core/trainingFeedback.js'
import { makeSet, withSet, patchSet, validCalendarDay } from './core/schema.js'
import { planSetIntentFields, planSlotId } from './core/plans.js'
import { trialSessionFresh } from './core/trainingSessionTiming.js'
import { trialSessionFor, markTrialSaved, finishTrialSession, undoTrialSaved, dismissTrialReview, committedTrialUndo, trialReminderDue, touchTrialSession, commonTrainingSessionEnabled, uniqueOpenedPlanSlot } from './core/friendTrialSession.js'
import { recordUsage, flushUsageReports, readUsageSharing } from './core/experienceMetrics.js'
import { sendUsageReport } from './core/experienceTransport.js'
import { screenUsageMetric } from './core/experienceFlow.js'
import { localDate, rolloverDay } from './core/date.js'
import { SCREEN, TAB_SCREEN, SCREEN_TAB, trainingTabProgress, eligiblePlanSetup, showInitialPlanSetup, initialTrainingScreen } from './core/navigation.js'
import { orphanRecoveryMessage } from './core/orphanRecovery.js'
import { useLayerStack } from './hooks/useLayerStack.js'
import { useSwipeTrack } from './hooks/useSwipeTrack.js'
import DataPage from './pages/DataPage.jsx'
import SettingsDrawer from './pages/SettingsDrawer.jsx'
import TrainingPage, { TrainingTabs } from './pages/TrainingPage.jsx'
import { addProfile, rememberSubstitution } from './state/session.js'
import { useStore } from './state/StoreContext.jsx'

// 地图页连同 58KB 的平面图按需加载：首屏只等主包，开屏不再多等这一块。
const MapPage = lazy(() => import('./pages/MapPage.jsx'))

const THEME_COLORS = { light: '#F6F4EF', dark: '#151311' }

/** Match the actual record date, not today's calendar. The caller decides
 * whether a new entry is eligible for automatic matching; historical
 * reviews are separately constrained by their originally captured slot IDs.
 */
export function matchingPlanSlotsForRecord(doc, device, row) {
  if (!row || !validCalendarDay(row.day) || !doc.profiles.some(profile => profile.id === row.profileId) ||
      typeof row.movementId !== 'string' || !row.movementId) return []
  const decisions = dayDecisionProjection(doc, device, row.profileId, row.day)
  const key = trainingMovementKey(row.movementId, doc)
  const choices = decisions.plan.moves.filter(({move}) => !decisions.skippedForDay[move.id]).map(({move}) => {
    const slotId = planSlotId(decisions.plan.scheme, decisions.plan.weekday, move)
    const selected = decisions.alternativeFor(slotId)
    return {move, slotId, selected, actual: selected || move.id}
  })
  const direct = choices.filter(item => trainingMovementKey(item.actual, doc) === key)
  // Preserve the old configured alternate fallback only when there is no
  // direct/explicitly selected task. More than one alternate stays ambiguous.
  const candidates = direct.length ? direct : choices.filter(item => !item.selected && item.move.altId &&
    trainingMovementKey(item.move.altId, doc) === key)
  return candidates.map(({slotId,move}) => ({slotId, name:move.name}))
}

export function safeCapturedReviewSlots(doc, device, row, captured, profileId = row?.profileId) {
  if (!row || row.profileId !== profileId || row.planSlotId || captured?.id !== row.id ||
      captured?.day !== row.day || !Array.isArray(captured.slots)) return []
  return matchingPlanSlotsForRecord(doc, device, row).filter(slot => captured.slots.includes(slot.slotId))
}

/** All NEW set-opening paths use a single intent resolver. A historical edit
 * or explicit free/plan input is never reinterpreted as a new matching task. */
export function resolveSetPlanContext(doc, device, ctx, today) {
  if (!ctx || ctx.editId || ctx.day !== today || Object.hasOwn(ctx, 'planSlotId') ||
      Array.isArray(ctx.planReviewSlots)) return ctx
  const slots = matchingPlanSlotsForRecord(doc,device,ctx)
  return {...ctx, ...uniqueOpenedPlanSlot(ctx,today,slots),
    ...(slots.length > 1 ? {planReviewSlots:slots.map(item=>item.slotId)} : {})}
}

/** A different actual movement cannot inherit the plan slot of the previous
 * one. Explicit free stays free; an ordinary new movement resolves afresh. */
export function differentReplacementContext(pending, equipmentId, movementId, day) {
  return { profileId:pending.profileId, movementId, equipmentId, day:pending.day || day,
    ...(pending.planSlotId === null && pending.planMatchOnDifferentMove !== true && !Array.isArray(pending.planReviewSlots) ? {planSlotId:null} : {}) }
}

/** A null plan slot is not proof of ambiguity: only the captured choices from
 * a multi-match entry may prompt review (including a saved pending set). */
export const capturedReviewCandidates = (record, candidates) =>
  !record || record.planSlotId || !Array.isArray(candidates) || candidates.length < 2 ? [] :
    [...new Set(candidates.filter(id => typeof id === 'string' && id.length > 0 && id.length <= 1024))]

/** 从地图开始记组：带上训练页正在看的那一天——补录历史时不能悄悄记到系统今天。 */
export const startSetFromMap = (day, equipmentId, movementId, { focus, originNonce, profileId, selectedDay } = {}) => {
  // The exact originating card may carry either an explicit plan task or
  // explicit free intent. A stale captured card must never silently bind a
  // different/new plan. Other, independently opened cards are normal entries.
  const captured = focus && Object.hasOwn(focus, 'planSlotId') && originNonce != null && originNonce === focus.nonce
  const exact = captured && profileId === focus.profileId && focus.day === day && selectedDay === day &&
    equipmentId === focus.equipmentId && canonicalMovementId(movementId) === canonicalMovementId(focus.moveId)
  return { movementId, equipmentId, day: day || localDate(),
    ...(captured ? {planSlotId: exact && typeof focus.planSlotId === 'string' && focus.planSlotId ? focus.planSlotId : null} : {}) }
}


/**
 * 「去地图自选其他器械」：换器械弹层和可能压在它下面的记组弹层一起关掉（不关的话记组会盖住地图和顶部提示条），
 * 并带走还原记组所需的全部上下文：来自修改已有组的 editId、用户在记组里改过的日期 day。
 */
export const beginMapPick = ({ close, pending, day }) => {
  close?.('replace')
  close?.('set')
  return { movementId: pending.movementId, title: pending.title || '', day: pending.day || day || localDate(), editId: pending.editId || '', ...mapDraft(pending) }
}

const mapDraft = (pending) => ({
  ...(Object.hasOwn(pending, 'planSlotId') ? { planSlotId: pending.planSlotId } : {}),
  ...(Array.isArray(pending.planReviewSlots) ? { planReviewSlots: pending.planReviewSlots } : {}),
  ...(pending.planMatchOnDifferentMove === true ? { planMatchOnDifferentMove: true } : {}),
  ...(pending.draft ? { draft: { ...pending.draft } } : {}),
  ...(pending.editBaseline ? { editBaseline: { ...pending.editBaseline } } : {}),
})
/** 选定器械后重建同一个记组入口，保留草稿和编辑时的原始记录。 */
export const pickedSetContext = (pending, equipmentId) => ({
  movementId: pending.movementId,
  equipmentId,
  ...mapDraft(pending),
  day: pending.day,
  ...(pending.editId ? { editId: pending.editId } : {}),
})

/** 前台按下一次本地午夜唤醒（兼容夏令时），离开时取消，回来再校准。 */
export function watchLocalDay(previous, onChange, source = document) {
  let timer
  const refresh = () => {
    clearTimeout(timer)
    if (source.visibilityState !== 'visible') return
    const now = new Date()
    const next = localDate(now)
    if (next !== previous) {
      const old = previous
      previous = next
      onChange(old, next)
    }
    const midnight = new Date(now)
    midnight.setHours(24, 0, 0, 0)
    timer = setTimeout(refresh, Math.max(1, midnight - now))
  }
  source.addEventListener('visibilitychange', refresh)
  refresh()
  return () => { clearTimeout(timer); source.removeEventListener('visibilitychange', refresh) }
}

function EmptyProfiles() {
  const { document: current, cloud, disconnectCloud, commit, notice, warning } = useStore()
  const [error, setError] = useState('')
  const createLocal = () => {
    if (cloud.roomKey && disconnectCloud() !== true) {
      setError('未能断开同步，尚未创建训练人。')
      return
    }
    const { document: next } = addProfile(current, '我')
    if (!commit(next, { expectedDocument: current })) setError('未能创建训练人，请重试。')
  }
  return (
    <main className="page-inner stack">
      <h1 className="t-title">没有可用的训练人</h1>
      <p className="t-sub">没有可显示的训练档案。你可以新建本机训练人，已删除的档案不会恢复。</p>
      <button type="button" className="btn btn-primary" onClick={createLocal}>{cloud.roomKey ? '断开同步并新建本机训练人' : '新建本机训练人'}</button>
      {orphanRecoveryMessage(current) && <p role="status">{orphanRecoveryMessage(current)}</p>}
      <ReadableBackupButton trainingDocument={current} />
      <RecoveryHistoryButton />
      {(notice || error || warning) && <p role="status">{notice || error || warning}</p>}
    </main>
  )
}

export default function App({buddyService, initialPlanIntent} = {}) {
  const { profile, device, recoveryRaw, document: trainingDocument } = useStore()
  // 网页首帧挂载完就告诉原生：带小人的系统开屏可以退场了（原生另有 1.5s 超时兜底，弱网也不会卡死）。
  useEffect(() => {
    window.EasyProShell?.markReady?.()
  }, [])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const theme = device.theme === 'system' ? (media.matches ? 'dark' : 'light') : device.theme
      document.documentElement.dataset.theme = theme
      // 浏览器 / PWA 的 theme-color 与原生壳的系统栏颜色一起跟随主题。
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme] || THEME_COLORS.light)
      window.EasyProShell?.setTheme?.(theme)
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [device.theme])

  if (typeof recoveryRaw === 'string') return <RecoveryExport raw={recoveryRaw} trainingDocument={trainingDocument} />

  // Empty documents are valid (e.g. the last profile was deleted on another device).
  // Never render profile-dependent children or create records simply by viewing them.
  return profile ? <TrainingApp buddyService={buddyService} initialPlanIntent={initialPlanIntent} /> : <EmptyProfiles />
}

function TrainingApp({buddyService, initialPlanIntent}) {
  const { document: trainingDocument, device, profile, updateDevice, switchProfile, cloud, commit, getCurrentDocument, disconnectCloud, runWhileCloudPaused, sync } = useStore()
  const layers = useLayerStack()
  useEffect(()=>{buddyService?.onLegacyScopeChanged?.()},[cloud.roomKey,buddyService?.onLegacyScopeChanged])
  const { open, close, replaceTail, isOpen, isMounted, anyOpen, topId, registerBackGuard } = layers
  // Scope changes remount the training app. Carry only a short-lived UI
  // destination, never a credential, training id or permission.
  const [returnedSettings,setReturnedSettings]=useState(buddyService?.resumeSettings||null)
  const returnedSettingsOpened=useRef(false)
  useEffect(()=>{
    if(!returnedSettings||returnedSettingsOpened.current)return
    returnedSettingsOpened.current=true
    open('settings',{reuseGuard:true});open('settings-sub')
    buddyService?.onResumeSettingsConsumed?.()
  },[returnedSettings,open,buddyService])
  const [targetSelection,setTargetSelection]=useState(null)
  const targetOptions=recordingTargets(buddyService,trainingDocument.profiles)
  const target=resolveRecordingTarget(buddyService,trainingDocument.profiles,targetSelection)
  const peerMode=target&&!target.own
  const chooseRecordingTarget=id=>{
    const latest=recordingTargets(liveBuddyService.current,buddyDocument.current.profiles)
    if(!latest.some(row=>row.id===id))return false
    setTargetSelection({actor:latest[0].id,target:id});close(TRAINING_BUDDY_SELECTOR_LAYER)
    return true
  }
  useEffect(()=>{
    if(targetSelection&&(!target||targetSelection.actor!==targetOptions[0]?.id||targetSelection.target!==target.id)){
      setTargetSelection(null)
      if(isOpen('partner-record'))close('partner-record')
    }
  },[targetSelection,target?.id,targetOptions[0]?.id])
  const [recordBuddy,setRecordBuddy]=useState(null)
  const [recordContext,setRecordContext]=useState(null)
  const [recordNonce,setRecordNonce]=useState(0)
  const liveBuddyService=useRef(buddyService)
  liveBuddyService.current=buddyService
  const [inboxWarning,setInboxWarning]=useState('')
  const buddyDocument=useRef(trainingDocument)
  buddyDocument.current=trainingDocument
  const inboxRunning=useRef(false)
  const inboxActive=useRef(false)
  useEffect(()=>{
    inboxActive.current=true
    if(!buddyService?.onInbox||formalInboxPaused(device))return()=>{inboxActive.current=false}
    const receive=async()=>{
      if(inboxRunning.current||!inboxActive.current||(document.visibilityState==='hidden'||navigator.onLine===false))return
      inboxRunning.current=true
      try{await buddyService.onInbox({getDocument:()=>buddyDocument.current,commit:(next,opts)=>inboxActive.current&&commit(next,opts)});if(inboxActive.current)setInboxWarning('')}
      catch(e){if(inboxActive.current)setInboxWarning(e.message)}finally{inboxRunning.current=false}
    }
    void receive();const interval=setInterval(receive,5000);document.addEventListener('visibilitychange',receive);window.addEventListener('online',receive)
    return()=>{inboxActive.current=false;clearInterval(interval);document.removeEventListener('visibilitychange',receive);window.removeEventListener('online',receive)}
  },[buddyService?.onInbox,device.partnerInboxPaused,device.accountSyncPaused,commit])
  const livePeer=recordBuddy?(buddyService?.partners?.find(p=>p.id===recordBuddy.id)||{...recordBuddy,allow:false}):null
  const liveRecordBuddy=livePeer?{...livePeer,displayName:buddyDisplayLabel(livePeer,buddyService?.partners)}:null
  const quickBuddy=singleRecordBuddy(buddyService)
  const startBuddyRecord=(p, context=null, replacingLayer=null)=>{
    const live=liveBuddyService.current
    const peer=live?.partners?.find(item=>item.id===p?.id)
    if(!live?.enabled||live.blocked||live.bindingRequired||!live.account||!live.recordClient||!isRecordBuddy(peer)||(live.stage2Buddy&&(!live.stage2Cap||peer.allowForMe!==true))||peer.id===live.account.userId)return false
    if(replacingLayer && !replaceTail(replacingLayer,['partner-record']))return false
    // This is a fresh user action on the current allowed peer, not a render.
    // Recover a previously blocked form from the durable exact draft without sending.
    partnerRecordSession(live.recordClient, peer.id, { explicitOpen:true })
    setRecordBuddy(peer);setRecordContext(context);setRecordNonce(n=>n+1)
    if(!replacingLayer)open('partner-record')
    return true
  }
  const selectorService=buddyService?.enabled?{...buddyService,warning:inboxWarning||buddyService.warning,
    inboxPaused:formalInboxPaused(device),onResumeInbox:()=>updateDevice({partnerInboxPaused:false,accountSyncPaused:false}),
    onEnrollPair:buddyService.onEnrollPair?args=>runWhileCloudPaused(()=>buddyService.onEnrollPair(args)):undefined,
    onRecord:buddyService.recordClient ? p=>startBuddyRecord(p) : buddyService.onRecord,
    onResolveLegacy:()=>{if(buddyService.legacyUnknown){close(TRAINING_BUDDY_SELECTOR_LAYER);open('settings');return true}return disconnectCloud()}}:null
  const [screen, setScreen] = useState(() => initialTrainingScreen(trainingDocument,profile,initialPlanIntent))
  const recordedScreen = useRef(null)
  useEffect(() => {
    if (recordedScreen.current === screen) return
    recordedScreen.current = screen
    const metric = screenUsageMetric(screen)
    if(metric) recordUsage(metric)
  }, [screen])
  const recordedSyncError = useRef(false)
  useEffect(() => {
    const error=sync?.status==='error'
    if(error&&!recordedSyncError.current)recordUsage('sync_error')
    recordedSyncError.current=error
  }, [sync?.status])
  // Only a valid reporting generation enables a network request. No dependency on an account,
  // room, trainer, or training document. Background errors never block training.
  useEffect(() => {
    let last = -Infinity
    const flush = () => {
      if(document.visibilityState === 'hidden' || navigator.onLine === false || !readUsageSharing()) return
      if(Date.now()-last<60_000)return
      last=Date.now();void flushUsageReports(sendUsageReport).catch(()=>{})
    }
    const timer=setTimeout(flush,1500), interval=setInterval(flush,300_000)
    document.addEventListener('visibilitychange',flush);window.addEventListener('online',flush)
    return()=>{clearTimeout(timer);clearInterval(interval);document.removeEventListener('visibilitychange',flush);window.removeEventListener('online',flush)}
  }, [])
  const [planIntent, setPlanIntent] = useState(() => initialTrainingScreen(trainingDocument,profile,initialPlanIntent)===SCREEN.WEEK
    ? {profileId:profile.id,intent:initialPlanIntent} : null)
  const planSetupEligible=eligiblePlanSetup(trainingDocument,profile)
  const showPlanSetup=showInitialPlanSetup(trainingDocument,profile)
  const clearPlanIntent=()=>setPlanIntent(null)
  const [mapVisited, setMapVisited] = useState(false)
  useEffect(() => { if (screen === SCREEN.MAP) setMapVisited(true) }, [screen])
  const [day, setDay] = useState(() => localDate())
  const [mapFocus, setMapFocus] = useState(null)
  // 换器械弹窗里点「去地图自选」后的选择态：地图顶部挂一行提示，选中器械即记住替换并直接进记组。
  const [mapPick, setMapPick] = useState(null)
  const activeMapPick = useRef(null)
  const currentOwner = useRef(profile.id)
  currentOwner.current = profile.id
  const pinOwner = (ctx) => {
    const owner = ctx.profileId || profile.id
    // A callback retained by an old picker must not create a new entry for the
    // newly selected person. A caller may explicitly retain its pinned owner.
    if (owner !== currentOwner.current || profile.id !== currentOwner.current) return null
    return { ...ctx, profileId: owner }
  }
  const guardedCallback = (owner, callback) => callback && ((...args) => {
    if (owner !== currentOwner.current) { showToast('训练人已切换，请重新选择'); return }
    return callback(...args)
  })
  const [setCtx, setSetCtx] = useState(null)
  const setSequence = useRef(0)
  const [trainingFeedback, setTrainingFeedback] = useState(null)
  const trialEnabled = commonTrainingSessionEnabled(FRIEND_PRODUCT_STAGE1_ENABLED, profile, peerMode)
  const trialDevice = useRef(device)
  trialDevice.current = device
  const [trialRemind, setTrialRemind] = useState(() => trialEnabled && trialReminderDue(device, profile.id) ? profile.id : '')
  const checkedTrialSessions = useRef(new Set())
  useEffect(() => {
    if (!trialEnabled || checkedTrialSessions.current.has(profile.id)) return
    checkedTrialSessions.current.add(profile.id)
    if (trialReminderDue(device, profile.id)) setTrialRemind(profile.id)
  }, [trialEnabled, profile.id, device])
  // Mobile WebViews can resume without remounting. Check only on return
  // from the background, and never interrupt an open record/editor sheet.
  const trialWasHidden = useRef(false)
  useEffect(() => {
    if (!trialEnabled) return
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') { trialWasHidden.current = true; return }
      if (!trialWasHidden.current) return
      trialWasHidden.current = false
      if (!anyOpen && trialReminderDue(trialDevice.current, profile.id)) setTrialRemind(profile.id)
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [trialEnabled, profile.id, anyOpen])
  const [trialUndo, setTrialUndo] = useState(null)
  const trialRepeatTime = useRef(0)
  const updateTrial = patch => {
    if (!patch || !updateDevice(patch)) return false
    trialDevice.current = { ...trialDevice.current, ...patch }
    return true
  }
  const trialState = trialSessionFor(trialDevice.current, profile.id)
  const trialActive = trialEnabled ? trialState.active : null
  const trialReviews = trialEnabled && !trialActive ? trialState.review.flatMap(item => {
    const row = trainingDocument.sets.find(set => set.id === item.id && set.profileId === profile.id && set.day === item.day && !set.planSlotId)
    if (!row) return []
    return [{ id:row.id, day:row.day, name:movementName(row.movementId,trainingDocument.movements),
      options:safeCapturedReviewSlots(trainingDocument,trialDevice.current,row,item,profile.id), baseline:row }]
  }) : []
  const confirmTrialReview = (review, slotId) => {
    if (!trialEnabled || anyOpen || currentOwner.current !== profile.id) return
    const doc = getCurrentDocument()
    const row = doc.sets.find(set => set.id === review.id && set.profileId === profile.id && !set.planSlotId)
    if (!sameEntry(row, review.baseline)) { showToast('记录已变化，请重新核对'); return }
    const stored = trialSessionFor(trialDevice.current,profile.id).review.find(item=>item.id===row.id && item.day===row.day)
    if (!stored || (slotId && !safeCapturedReviewSlots(doc,trialDevice.current,row,stored,profile.id).some(item=>item.slotId===slotId))) {
      showToast('计划已变化，请重新核对'); return
    }
    // Explicitly resolving a pre-version ambiguous row is a user edit; mark
    // only this row so even a confirmed free choice cannot fall back again.
    if (slotId || row.planIntentVersion !== 1 || row.planSlotId !== null) {
      if (!commit(patchSet(doc,row.id,{planIntentVersion:1,planSlotId:slotId || null}),{expectedDocument:doc})) return
    }
    updateTrial(dismissTrialReview(trialDevice.current,profile.id,row.id))
    showToast('已确认')
  }
  const trialCanEnd = Boolean(trialActive?.ids.some(id => trainingDocument.sets.some(row => row.id===id && row.profileId===profile.id && row.day===trialActive.day)))
  const endTrial = () => {
    if (!trialEnabled || currentOwner.current !== profile.id || anyOpen) return
    const finished = finishTrialSession(trialDevice.current, profile.id, false)
    if (!finished || !updateTrial(finished.patch)) return
    setTrialRemind('')
    setTrialUndo(null)
    showToast(trialCanEnd ? (trialActive?.day===localDate() ? '今天练得不错！' : '训练完成！') : '已结束训练')
  }
  const continueTrial = () => {
    if (!trialEnabled || anyOpen || currentOwner.current !== profile.id) return
    const touched = touchTrialSession(trialDevice.current, profile.id)
    if (touched && updateTrial(touched)) setTrialRemind('')
  }
  const undoTrial = () => {
    const candidate = trialUndo
    if (!candidate || !trialEnabled || candidate.profileId !== currentOwner.current || anyOpen || candidate.day !== localDate()) return
    if (candidate.undo() !== true) return
    trialRepeatTime.current = 0
    updateTrial(undoTrialSaved(trialDevice.current, profile.id, candidate.id))
    setTrialUndo(null)
    setTrainingFeedback(null)
    showToast('已撤销这一组')
  }
  useEffect(() => {
    if (!trialUndo) return
    const timer = setTimeout(() => setTrialUndo(null), 12000)
    return () => clearTimeout(timer)
  }, [trialUndo])
  useEffect(() => { setTrialUndo(null) }, [profile.id, day])

  const [replaceCtx, setReplaceCtx] = useState(null)
  const [sportCtx, setSportCtx] = useState(null)
  const [bodyCtx, setBodyCtx] = useState(null)
  const [picker, setPicker] = useState(null)
  const pickerSequence = useRef(0)
  const [dateCtx, setDateCtx] = useState(null)
  const [chart, setChart] = useState(null)
  const chartSequence = useRef(0)
  // AI 模板导入弹层由 App 统一挂载（走弹层栈）：系统返回键先关它，横滑也由 anyOpen 锁住。
  const [planImport, setPlanImport] = useState(null)

  // Map replacement is a view/layer transition, not dismissal of the draft.
  // Replace its whole tail atomically so Android never gets a false "exit"
  // notification and browser history doesn't bounce during a same-document back.
  const finishMapPick = (pending, nextCtx, nextScreen = pending.returnScreen, { popped = false } = {}) => {
    if (activeMapPick.current !== pending) return
    activeMapPick.current = null
    setMapPick(null)
    setMapFocus(null)
    const destination=nextScreen??SCREEN.TODAY
    // The swipe hook optimistically sets --screen before a map-pick cancel
    // decides where the pinned draft returns. Explicitly settle the actual
    // target even when React's screen value was already the same.
    swipe.ref.current?.style.setProperty('--screen',String(destination))
    setScreen(destination)
    if (nextCtx) {
      const history = pending.returnHistory && pending.profileId === currentOwner.current
      setTrainingFeedback(null)
      const pinned = {...nextCtx, profileId:pending.profileId}
      setSetCtx({ ...(pending.profileId === currentOwner.current
        ? resolveSetPlanContext(trainingDocument,trialDevice.current,pinned,localDate()) : pinned), nonce: ++setSequence.current })
      const tail = history ? ['history', 'set'] : ['set']
      if (!replaceTail('map-pick', tail)) {
        // Profile/layer lifecycle may have closed the map layer already.
        close('equipment')
        if (history) open('history')
        open('set')
      }
    } else if (!popped) {
      close('map-pick')
    }
  }
  const cancelMapPick = (pending, target = pending.returnScreen, opts) => {
    const ctx = pending.draft ? pickedSetContext(pending, pending.draft.equipmentId) : null
    finishMapPick(pending, ctx, ctx ? pending.returnScreen : target, opts)
  }
  const mapBack = useRef(null)
  mapBack.current = () => {
    const pending = activeMapPick.current
    if (!pending) return true
    if (!pending.draft) {
      // Let the stack consume its existing history entry when there is no
      // form underneath; closing it from popstate would navigate twice.
      cancelMapPick(pending, pending.returnScreen, { popped: true })
      return true
    }
    cancelMapPick(pending)
    return false  // already replaced map-pick with the restored form tail
  }
  useLayoutEffect(() => registerBackGuard('map-pick', () => mapBack.current()), [registerBackGuard])

  const goScreen = (next) => {
    if (next !== SCREEN.MAP && screen === SCREEN.MAP && mapPick) {
      cancelMapPick(mapPick, next)
      return
    }
    if (next !== SCREEN.MAP && screen === SCREEN.MAP) {
      for (const id of ['personal-gym-add','personal-gym-rename','equipment']) close(id)
    }
    if (next !== SCREEN.MAP) {
      setMapFocus(null)
      setMapPick(null)
    }
    if (next!==SCREEN.WEEK) clearPlanIntent()
    setScreen(next)
  }
  const trainingNav = useRef(null)
  const updateNavProgress = (progress, following) => {
    const node = trainingNav.current
    if (!node) return
    node.dataset.following = String(following)
    node.style.setProperty('--tab-progress', String(trainingTabProgress(progress)))
  }
  const swipe = useSwipeTrack({ count: 4, index: screen, onIndex: goScreen, locked: anyOpen && topId !== 'map-pick', onProgress: updateNavProgress })

  // A keyboard/focus target in an inactive panel must not survive a swipe.
  // Keep main tab and toolbar focus untouched; only blur the displaced panel.
  useLayoutEffect(()=>{
    const track=swipe.ref.current, focused=document.activeElement
    if(track?.contains(focused)&&!track.children[screen]?.contains(focused)) focused?.blur?.()
  },[screen,swipe.ref])
  const choosePlan=()=>{
    if(!showPlanSetup)return
    setPlanIntent({profileId:profile.id,intent:'choose'})
    goScreen(SCREEN.WEEK)
  }

  const initialToday = useRef(day)
  useEffect(() => watchLocalDay(initialToday.current, (previous, now) => {
    initialToday.current = now
    setDay((selected) => rolloverDay(previous, selected, now))
  }), [])

  // 换人后，地图上「设为当前替换器械」不能再指向上一位的动作。
  const priorOwner = useRef(profile.id)
  useLayoutEffect(() => {
    if (priorOwner.current === profile.id) return
    priorOwner.current = profile.id
    clearPlanIntent()
    // Leave existing entry contexts pinned to their owner. Their forms will
    // refuse cross-owner writes. Never hand a stale chooser callback to B.
    // A normal map entry may have its equipment card underneath. Keep that
    // pinned form readable instead of closing it along with the stale card.
    if (!mapPick && isOpen('equipment') && isOpen('set')) replaceTail('equipment', ['set'])
    for (const id of ['personal-gym-add','personal-gym-rename','equipment', 'replace', 'picker', 'date', 'planImport', 'chart']) close(id)
    if (mapPick) {
      if (mapPick.draft) {
        cancelMapPick(mapPick)
        showToast('训练人已切换，原记组尚未保存')
      } else {
        finishMapPick(mapPick, null)
      }
    }
    setMapFocus(null)
  }, [profile.id])

  // 反馈只属于当前训练人、日期与可见训练页，离开即丢弃，不在返回时重播。
  useEffect(() => { setTrainingFeedback(null) }, [profile.id, day, screen])
  useEffect(() => {
    if (!trainingFeedback) return
    const timer = setTimeout(() => setTrainingFeedback((current) => current === trainingFeedback ? null : current), trainingFeedback.label || trainingFeedback.dayComplete ? 2400 : 550)
    return () => clearTimeout(timer)
  }, [trainingFeedback])

  const onTrainingSaved = (event, ordinaryMessage, saved = null) => {
    if (trialEnabled && !event) setTrialUndo(null)
    const record = saved?.record || (event && getCurrentDocument().sets.find(row=>row.id===event.setId))
    // Review only slots captured for an ambiguous entry. An explicitly free
    // continuation is null too, but has no review metadata. Keep the original
    // candidate list; later review filters it against the live owner/plan.
    const slots = capturedReviewCandidates(record, saved?.planReviewSlots ?? event?.planReviewSlots)
    const sessionEvent = event || (slots.length > 1 && record ? {setId:record.id,profileId:record.profileId,day:record.day} : null)
    if (trialEnabled && sessionEvent?.profileId === currentOwner.current && sessionEvent?.day === localDate()) {
      checkedTrialSessions.current.add(profile.id)
      const patch = markTrialSaved(trialDevice.current, profile.id, sessionEvent, localDate(), slots)
      if (patch) updateTrial(patch)
      setTrialRemind('')
      if (event && saved?.record?.id === event.setId && typeof saved.undo === 'function') {
        setTrialUndo({ id:event.setId, profileId:event.profileId, day:event.day, undo:saved.undo })
      } else setTrialUndo(null)
    }
    if (!event || event.profileId !== profile.id) {
      showToast(ordinaryMessage)
      return
    }
    trainingHaptic(event)
    if (screen === SCREEN.TODAY && day === event.day && event.rowVisible) setTrainingFeedback(event)
    else showToast(event.label || ordinaryMessage)
  }

  const repeatTrialSet = (draft, source) => {
    if (!trialEnabled || anyOpen || !draft || day !== localDate() || draft.day !== day ||
      draft.profileId !== currentOwner.current || source !== getCurrentDocument()) return false
    // A repeat button may have been rendered before the phone was idle for
    // four hours. Recheck the boundary at the click, not only at render.
    if (!trialSessionFresh(trialSessionFor(trialDevice.current, profile.id).active)) {
      if (trialReminderDue(trialDevice.current, profile.id)) {
        setTrialRemind(profile.id)
        showToast('上次训练已间隔较久，请重新记组或继续记录')
      } else showToast('训练状态已变化，请重新记组')
      return false
    }
    const intent = planSetIntentFields({ document: source, profile, ctx: draft, day })
    if ((intent.planSlotId ?? null) !== (draft.planSlotId ?? null)) { showToast('今日计划已变化，请重新记组'); return false }
    if (Date.now() - trialRepeatTime.current < 350) return false
    const {planSlotId: _requestedSlot, ...fields} = draft
    const record = makeSet({...fields,...intent})
    const next = withSet(source, record)
    if (!commit(next, { expectedDocument: source })) return false
    trialRepeatTime.current = Date.now()
    const saved = committedTrialUndo(record, { getCurrentDocument, currentOwner:()=>currentOwner.current, commit })
    onTrainingSaved(createTrainingFeedback({ document:source, next:getCurrentDocument(), device:trialDevice.current, set:saved?.record||record }), '已记一组', saved)
    return true
  }

  const openSet = (ctx) => {
    const pinned = pinOwner(ctx)
    if (!pinned) return
    const record = pinned.editId ? trainingDocument.sets.find(row => row.id === pinned.editId && row.profileId === pinned.profileId) : null
    const movementId = pinned.editId ? record?.movementId : pinned.movementId
    if ((!pinned.editId || record) && (typeof movementId !== 'string' || !movementId.trim())) {
      showToast('原记录缺少动作信息，请先导出备份核对。')
      return
    }
    setTrainingFeedback(null)
    setSetCtx({ ...resolveSetPlanContext(trainingDocument,trialDevice.current,pinned,localDate()), nonce: ++setSequence.current })
    open('set')
  }
  // Only after the local save has committed and the user explicitly tapped
  // the named peer shortcut, switch the modal tail, not the local profile.
  const startBuddyAfterOwn = (fields) => {
    const live=liveBuddyService.current
    const eligible=singleRecordBuddy(live)
    const context=partnerAlternationContext(fields)
    if(!eligible||eligible.id!==quickBuddy?.id||!context||!isOpen('set')||topId!=='set'||(setCtx?.profileId||profile.id)!==currentOwner.current)return false
    return startBuddyRecord(eligible, {...context, localProfileId:currentOwner.current, actorId:live.account.userId}, 'set')
  }
  const nextOwnAfterBuddy = () => {
    const live=liveBuddyService.current
    const context=recordContext
    if(!context || context.localProfileId!==currentOwner.current || context.actorId!==live?.account?.userId || context.own?.day!==localDate() || !isOpen('partner-record') || topId!=='partner-record') return
    if(!replaceTail('partner-record',['set']))return
    // Reuse the normal local prefill, which reads only this local profile's sets.
    setTrainingFeedback(null)
    setSetCtx({ ...context.own,profileId:context.localProfileId,nonce:++setSequence.current })
  }
  const openReplace = (ctx) => {
    const pinned = pinOwner(ctx)
    if (!pinned) return
    setReplaceCtx(pinned)
    open('replace')
  }
  const openSport = (ctx) => {
    const pinned = pinOwner(ctx)
    if (!pinned) return
    setSportCtx(pinned)
    open('sport')
  }
  const openBody = (ctx) => {
    const pinned = pinOwner(ctx)
    if (!pinned) return
    setBodyCtx(pinned)
    open('body')
  }
  const openChart = (entry) => {
    const pinned = pinOwner(entry)
    if (!pinned) return
    setChart({ ...pinned, nonce: ++chartSequence.current })
    open('chart')
  }
  // 通用选择器也走弹层栈：系统返回键先关它，页面不用各自管开关。
  const openPicker = (config) => {
    const pinned = pinOwner(config)
    if (!pinned) return
    setPicker({ ...pinned, onPick: guardedCallback(pinned.profileId, pinned.onPick), onCreate: guardedCallback(pinned.profileId, pinned.onCreate), nonce: ++pickerSequence.current })
    open('picker')
  }
  // 日期选择同样走弹层栈；nonce 只用来让每次打开都重建弹层，翻到的月份不会停在上一回。
  const openDate = (config) => {
    const pinned = pinOwner(config)
    if (!pinned) return
    setDateCtx({ ...pinned, onPick: guardedCallback(pinned.profileId, pinned.onPick), nonce: Date.now() })
    open('date')
  }
  // AI 模板导入（整周 / 单日共用一个弹层）也走弹层栈；页面只管把上下文交给 App，导入成功的收尾由调用方自己接。
  const openPlanImport = (config) => {
    const pinned = pinOwner(config)
    if (!pinned) return
    setPlanImport({ ...pinned, onImported: guardedCallback(pinned.profileId, pinned.onImported), nonce: Date.now() })
    open('planImport')
  }

  // 带上正在看的那一天：补录历史时从地图设的替换器械要记到那一天，不能悄悄记到今天。
  const locate = (equipmentId, moveId = '', intent = {}) => {
    if (profile.id !== currentOwner.current) return
    setMapFocus({ equipmentId, moveId, day, profileId: profile.id, nonce: Date.now(),
      ...(Object.hasOwn(intent, 'planSlotId') ? { planSlotId: intent.planSlotId } : {}) })
    setScreen(SCREEN.MAP)
  }

  const useAsReplacement = (equipmentId) => {
    if (mapFocus?.profileId !== currentOwner.current || !mapPlanReplacementAllowed(trainingDocument, device, profile, mapFocus, day)) return
    const moveId = mapFocus?.moveId
    if (!moveId || !replacementChoice(equipmentId, moveId)?.sameMove) return
    updateDevice({ subs: rememberSubstitution(device, profile.id, mapFocus.day || localDate(), moveId, equipmentId) })
    setMapFocus(null)
    close('equipment')
    setScreen(SCREEN.TODAY)
  }

  const pickReplacement = (equipmentId, movementId) => {
    if (!replaceCtx || replaceCtx.profileId !== currentOwner.current) return
    const choice = replacementChoice(equipmentId, replaceCtx.movementId, movementId)
    if (!choice || (!choice.sameMove && replaceCtx.editId)) return
    close('replace')
    if (choice.sameMove) replaceCtx.onPick(equipmentId)
    else openSet(differentReplacementContext(replaceCtx,equipmentId,choice.movementId,day))
  }

  // 换器械弹窗里的「去地图自选其他器械」：关掉弹层、切到地图进入替换器械选择态。
  const pickFromMap = () => {
    const pending = replaceCtx
    if (!pending || pending.profileId !== currentOwner.current) return
    const returnHistory = isOpen('history')
    const from = returnHistory ? 'history' : isOpen('set') ? 'set' : 'replace'
    if (!replaceTail(from, ['map-pick'])) return
    const pick = { ...beginMapPick({ pending, day }), profileId: pending.profileId, returnHistory, returnScreen: screen, nonce: Date.now() }
    activeMapPick.current = pick
    setMapPick(pick)
    setMapFocus(null)
    setScreen(SCREEN.MAP)
  }

  // 选择态下在地图确认使用这台器械：记住为当日替换，并直接进记组（用正在看的那一天）。
  const usePickedEquipment = (equipmentId, movementId) => {
    const pending = mapPick
    if (!pending || pending !== activeMapPick.current || pending.profileId !== currentOwner.current || profile.id !== currentOwner.current) return
    const choice = replacementChoice(equipmentId, pending.movementId, movementId)
    if (!choice || (!choice.sameMove && pending.editId)) {
      showToast('请选择支持原动作的器械')
      return
    }
    // 从编辑页去地图选器械期间，记录也可能被另一台设备删除。
    // 不为已失效的编辑目标写入替换设置；返回同一记组入口显示不可用提示。
    const currentEdit = pending.editId && trainingDocument.sets.find((set) => set.id === pending.editId && set.profileId === profile.id)
    const targeted = Object.hasOwn(pending, 'planSlotId')
      ? Boolean(pending.planSlotId)
      : currentEdit?.planIntentVersion === 1
        ? Boolean(currentEdit.planSlotId)
        : Boolean(currentEdit?.planSlotId || profile.gymMode !== 'generic')
    if (choice.sameMove && targeted &&
      (!pending.editId || (currentEdit && (!pending.editBaseline || sameEntry(pending.editBaseline, currentEdit))))) {
      updateDevice({ subs: rememberSubstitution(device, profile.id, pending.day, pending.movementId, equipmentId) })
    }
    finishMapPick(pending, choice.sameMove ? pickedSetContext(pending, equipmentId) : differentReplacementContext(pending,equipmentId,choice.movementId,day))
  }

  return (
    <Chrome friendTrial={trialEnabled} accountName={buddyService?.account?.accountName} accountOwnerId={buddyService?.account?.userId} accountSyncWarning={buddyService?.autoSyncWarning} recordingTarget={target} tab={peerMode?'training':SCREEN_TAB[screen]} onTab={(tab) => goScreen(TAB_SCREEN[tab])} onOpenSettings={() => {setReturnedSettings(null);open('settings')}} onOpenTrainingSelector={target ? ()=>open(TRAINING_BUDDY_SELECTOR_LAYER) : buddyService?.enabled && buddyService.account && !buddyService.blocked && !buddyService.bindingRequired && buddyService.recordClient && buddyService.partners?.some(isRecordBuddy) ? ()=>open(TRAINING_BUDDY_SELECTOR_LAYER) : undefined}>
      {peerMode?<BuddyTargetWorkspace key={target.id} target={target} onRecord={hint=>startBuddyRecord({id:target.id},hint?{target:hint}:null)} onToday={buddyService.onBuddyToday} onEdit={buddyService.onEditBuddySet} refreshKey={recordNonce+':'+isOpen('partner-record')} onOwn={()=>chooseRecordingTarget(targetOptions[0].id)}/>:<>
      <TrainingTabs active={screen} onScreen={goScreen} navRef={trainingNav} />
      <div className="track" ref={swipe.ref} {...swipe.handlers} style={{ '--screen': screen }}>
        <section className="panel" data-screen="map" inert={screen !== SCREEN.MAP} aria-hidden={screen !== SCREEN.MAP}>
          {(mapVisited || screen === SCREEN.MAP) && <MapErrorBoundary hasDraft={Boolean(mapPick?.draft)} onReturn={() => mapPick ? cancelMapPick(mapPick) : goScreen(SCREEN.TODAY)}>
            <Suspense fallback={<div className="map-page map-loading" role="status">正在加载地图…</div>}>
              <MapPage
                day={day}
                focus={mapFocus}
                layers={layers}
                pick={mapPick}
                onCancelPick={() => mapPick && cancelMapPick(mapPick)}
                onReturnToTraining={() => goScreen(SCREEN.TODAY)}
                onStartPersonalSet={openSet}
                onStartSet={(equipmentId, movementId, originNonce) => (mapPick ? usePickedEquipment(equipmentId, movementId) : openSet(startSetFromMap(mapFocus?.day || day, equipmentId, movementId,
                  { focus: mapFocus, originNonce, profileId: currentOwner.current, selectedDay: day })))}
                onUseAsReplacement={(equipmentId) => (mapPick ? usePickedEquipment(equipmentId) : useAsReplacement(equipmentId))}
              />
            </Suspense>
          </MapErrorBoundary>}
        </section>
        <TrainingPage feedback={screen === SCREEN.TODAY ? trainingFeedback : null} screen={screen} layers={layers} day={day} onDay={setDay} onLocate={locate} onOpenSet={openSet} onOpenReplace={openReplace} onOpenSport={openSport} openPicker={openPicker} openDate={openDate} openPlanImport={openPlanImport}
          trialSession={trialEnabled ? {
            active: trialCanEnd,
            remind: trialCanEnd && trialRemind===profile.id,
            offer: false,
            undoId: trialUndo?.profileId===profile.id && trialUndo?.day===day ? trialUndo.id : null,
            onContinue:continueTrial,
            onEnd:endTrial,
            onUndo:undoTrial,
            onRepeat:repeatTrialSet,
            reviews:trialReviews,onReview:confirmTrialReview,
          } : null}
          showPlanSetup={showPlanSetup} planSetupEligible={planSetupEligible} onChoosePlan={choosePlan} onOpenWeek={choosePlan}
          initialPlanIntent={planIntent?.profileId===profile.id&&planSetupEligible?planIntent.intent:undefined} onPlanIntentConsumed={clearPlanIntent} onGoToday={() => goScreen(SCREEN.TODAY)} />
        <section className="panel" data-screen="data" inert={screen !== SCREEN.DATA} aria-hidden={screen !== SCREEN.DATA}>
          <DataPage
            active={screen === SCREEN.DATA}
            onOpenBody={openBody}
            onOpenSet={openSet}
            onOpenBodyDetail={() => open('bodyDetail')}
            onOpenHistory={() => open('history')}
            onOpenGrowth={() => open('growth')}
            onOpenChart={openChart}
          />
        </section>
      </div>
      {/* 数据页弹层必须在轨道外，且排在编辑弹层之前：从历史 / 身体数据点进去的编辑面板才能浮在最上层。 */}
      <DataSheets
        layers={layers}
        chart={chart}
        onCloseChart={() => close('chart')}
        onOpenChart={openChart}
        onOpenSet={openSet}
        onOpenSport={openSport}
        onOpenBody={openBody}
      />
      </>}
      {/* 弹层用 isMounted 挂载：关掉后还会多留一小会儿播退场动画，open 则告诉它现在该不该退场。 */}
      {target&&isMounted(TRAINING_BUDDY_SELECTOR_LAYER)&&<RecordingTargetSelector targets={targetOptions} currentId={target.id} onSelect={chooseRecordingTarget} onClose={()=>close(TRAINING_BUDDY_SELECTOR_LAYER)} open={isOpen(TRAINING_BUDDY_SELECTOR_LAYER)}/>}
      {!target&&buddyService?.enabled && isMounted(TRAINING_BUDDY_SELECTOR_LAYER) && <TrainingBuddySelector profiles={trainingDocument.profiles} currentId={profile.id} onSelect={switchProfile} service={selectorService} layers={layers} />}
      {isMounted('settings') && <SettingsDrawer initialSettingsView={returnedSettings} open={isOpen('settings')} layers={layers} onClose={() => {setReturnedSettings(null);close('settings')}} onOpenMyGym={() => { close('settings'); goScreen(SCREEN.MAP) }} formalAccount={buddyService?.account&&!buddyService.bindingRequired} onAccountBackup={buddyService?.onAccountBackup} buddyService={selectorService || (buddyService?.offlineOwner ? buddyService : null)} />}
      {liveRecordBuddy&&buddyService?.recordClient&&isMounted('partner-record')&&<PartnerRecordSheet key={liveRecordBuddy.id+':'+recordNonce} buddy={liveRecordBuddy} client={buddyService.recordClient} layers={layers} open={isOpen('partner-record')} onClose={()=>close('partner-record')} initialContext={recordContext?.target} todayOnly={buddyService.stage2Buddy} onNextOwnSet={recordContext?.own ? nextOwnAfterBuddy : undefined}/> }
      {isMounted('set') && setCtx && (
        <SetSheet
          key={`${setCtx.editId || setCtx.movementId}:${setCtx.equipmentId || ''}:${setCtx.nonce}`}
          ctx={setCtx}
          open={isOpen('set')}
          openPicker={openPicker}
          openDate={openDate}
          onClose={() => close('set')}
          onReplace={openReplace}
          onTrainingSaved={onTrainingSaved}
          quickBuddyName={quickBuddy ? buddyDisplayLabel(quickBuddy,buddyService?.partners) : ''}
          onSaveThenBuddy={quickBuddy ? startBuddyAfterOwn : undefined}
        />
      )}
      {isMounted('picker') && picker && <PickerSheet key={picker.nonce} {...picker} open={isOpen('picker')} onClose={() => close('picker')} />}
      {isMounted('date') && dateCtx && (
        <DateSheet key={dateCtx.nonce} value={dateCtx.value} onPick={dateCtx.onPick} open={isOpen('date')} onClose={() => close('date')} />
      )}
      {isMounted('replace') && replaceCtx && <ReplaceSheet ctx={replaceCtx} open={isOpen('replace')} onClose={() => close('replace')} onPick={pickReplacement} onPickFromMap={pickFromMap} />}
      {isMounted('planImport') && planImport && (
        <PlanImportSheet
          key={planImport.nonce}
          mode={planImport.mode}
          weekday={planImport.weekday}
          scheme={planImport.scheme}
          profileId={planImport.profileId}
          open={isOpen('planImport')}
          onClose={() => close('planImport')}
          onImported={planImport.onImported}
        />
      )}
      {isMounted('sport') && sportCtx && <SportSheet ctx={sportCtx} open={isOpen('sport')} onClose={() => close('sport')} openDate={openDate} />}
      {isMounted('body') && bodyCtx && <BodySheet ctx={bodyCtx} open={isOpen('body')} onClose={() => close('body')} openDate={openDate} />}
    </Chrome>
  )
}
