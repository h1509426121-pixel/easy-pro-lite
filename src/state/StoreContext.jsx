import { revisedWeeks, revisionKey } from '../core/weekRevision.js'
import { bindDocumentLegacyMovements } from '../core/movements.js'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { normalizeCloudEndpoint } from '../core/cloudConfig.js'
import { CLOUD_KEY, createSyncRunner, loadCloudState, prepareLocalCommit, saveCloudState, stampKey, syncOnce } from '../core/cloudSync.js'
import { createSyncWakeups, FOREGROUND_SYNC_INTERVAL } from '../core/syncWakeups.js'
import { legacyRecoveryEligible, legacyRecoveryCode, verifyLegacyReconnect } from '../core/legacyReconnect.js'
export { legacyRecoveryCode, verifyLegacyReconnect } from '../core/legacyReconnect.js'
import { STORE_KEY, DEVICE_KEY, preserveRecoveryRaw } from '../core/store.js'
import { parseBackup } from '../core/schema.js'
import { isoNow } from '../core/date.js'
import { GUEST_ORIGIN_KEY } from '../core/freshOnboarding.js'
import { FRIEND_TRIAL_ENABLED } from '../core/friendTrialConfig.js'
import { FRIEND_TRIAL_ENABLED as FRIEND_PRODUCT_ENABLED, isTrialGuest } from '../core/trialGuest.js'
import { PROTECTED_PAIR_CONFIG_KEY } from '../core/protectedPairConfig.js'
import { DEVICE_RECOVERY_ENABLED, DEVICE_RECOVERY_KEY, checkDeviceRecovery, disableDeviceRecovery, isDeviceToken, reportDeviceReady, revokeDevice } from '../core/deviceRecovery.js'
import { commitDevice, commitDocument, openSession, replaceDocument, resolveProfileId, storageErrorText } from './session.js'
import { recordUsage } from '../core/experienceMetrics.js'

const StoreContext = createContext(null)
const ENV = import.meta.env || {}

// Public endpoint defaults support existing persisted legacy room configuration only.
// No built-in legacy room identifier or join action; fresh users remain local.
const PUBLIC_ENDPOINT = 'https://imamiqvdqyhhxbzabnao.supabase.co'
const TRUSTED_LEGACY_ENDPOINT = ENV.VITE_SUPABASE_URL || PUBLIC_ENDPOINT
const PUBLIC_ANON_KEY = 'sb_publishable_fHXqlbBUM2WFbl2mHdja6w_AqmoT0bW'

export const withEnvDefaults = (cloud, localOnly = FRIEND_TRIAL_ENABLED) => localOnly ? { ...cloud, endpoint:'', anonKey:'', roomKey:'', offline:true, cursor:0, lastPushAt:'', stamps:{} } : ({
  ...cloud,
  endpoint: cloud.endpoint || ENV.VITE_SUPABASE_URL || PUBLIC_ENDPOINT,
  anonKey: cloud.anonKey || ENV.VITE_SUPABASE_ANON_KEY || PUBLIC_ANON_KEY,
  roomKey: cloud.offline ? '' : cloud.roomKey || '',
})

const keepProfile = (document, { profileId, device }) =>
  document.profiles.some((profile) => profile.id === profileId) ? profileId : resolveProfileId(document, device)

/** 全局状态：文档与设备设置。每次操作都经 saveDocument / saveDevice 同步落盘并回读校验，失败时给出提示而不是假装成功。 */
export function StoreProvider({ storage, children, syncFetch, syncRouteActive, onPairSyncReady, accountSyncV4 = false }) {
  const store = storage || globalThis.localStorage
  const [session, setSession] = useState(() => openSession(store))
  const [notice, setNotice] = useState('')
  // Isolated trial only, or provably new never-shared guest. Existing legacy
  // devices continue using their original room, cursor, stamps and pending queue.
  const localOnly = FRIEND_TRIAL_ENABLED || (!store.ownerId && FRIEND_PRODUCT_ENABLED && isTrialGuest(store))
  const [cloud, setCloud] = useState(() => withEnvDefaults(loadCloudState(store), localOnly))
  const [sync, setSync] = useState({ status: cloud.roomKey ? 'idle' : 'off', message: '' })
  const [deviceRecoveryCode,setDeviceRecoveryCode]=useState('')
  const deviceReady=useRef({token:'',cursor:-1,busy:false})
  // 冷启动、重连、切通道后先执行一次全量对账，防止本机 cursor 超前于实际保存文档导致漏拉或漏补传。
  const needsFullReconcile=useRef(true)

  bindDocumentLegacyMovements(session.document)
  const documentRef = useRef(session.document)
  const getCurrentDocument = useCallback(() => documentRef.current, [])
  const deviceRef = useRef(session.device)
  const cloudRef = useRef(cloud)
  const timer = useRef(0)
  const schedule = useRef(() => {})
  const active = useRef(true)
  const epoch = useRef(0)
  const requestRef = useRef(() => {})
  const enrolling=useRef(false)
  const inFlight = useRef(null)
  const wakeups = useMemo(() => createSyncWakeups({
    enabled: () => active.current && !enrolling.current && Boolean(cloudRef.current.roomKey),
    available: () => globalThis.document?.visibilityState !== 'hidden' && globalThis.navigator?.onLine !== false,
    busy: () => Boolean(inFlight.current),
    request: () => requestRef.current(),
  }), [])
  const disk = useRef(null)
  if (!disk.current) disk.current = { doc: store.getItem(STORE_KEY), cloud: store.getItem(CLOUD_KEY) }
  // Marker only controls optional local-data copying, never authenticated ownership.
  // Any import, legacy-room activation or changed profile roster permanently
  // retires this convenience path; no implicit recreation on restart.
  const invalidateGuestOrigin = () => {
    if(store.ownerId)return
    if(store.getItem(GUEST_ORIGIN_KEY)!==null){
      store.removeItem(GUEST_ORIGIN_KEY)
      if(store.getItem(GUEST_ORIGIN_KEY)!==null)throw new Error('无法核对本机档案来源，请先导出备份。')
    }
  }
  const assertCurrent = useCallback(() => {
    // Once enrollment writes the protected-routing marker, the already
    // mounted legacy page may neither issue another public request nor
    // apply a late response. The newly mounted protected host injects syncFetch.
    if(!store.ownerId&&!syncFetch&&store.getItem(PROTECTED_PAIR_CONFIG_KEY)!==null)
      throw new Error('双人空间访问方式已更新，请重新打开，原记录保留。')
    if (store.getItem(STORE_KEY) !== disk.current.doc || store.getItem(CLOUD_KEY) !== disk.current.cloud) {
      throw new Error('另一个页面已更新数据或同步设置；本页操作已停止，请刷新后再试。')
    }
  }, [store,syncFetch])
  // 启动无法保存唯一损坏原件时，后续操作也要遵守同一保护，而不只是跳过这次启动快照。
  const recovery = useRef(session.recoveryRaw)
  const assertDocumentSafe = useCallback(() => {
    assertCurrent()
    if (typeof recovery.current === 'string') {
      preserveRecoveryRaw(store, recovery.current)
      recovery.current = undefined
      setSession(current => ({ ...current, recoveryRaw: undefined, warning: '异常原件已另存，请核对恢复后的训练记录。' }))
    }
  }, [assertCurrent, store])
  const stopPending = useCallback(() => {
    epoch.current++
    clearTimeout(timer.current)
    wakeups.reset()
    inFlight.current?.abort()
  }, [wakeups])

  const runWhileCloudPaused=useCallback(async action=>{
    if(enrolling.current||typeof action!=='function')throw new Error('正在核对双人同步，请稍候。')
    enrolling.current=true;stopPending()
    try{return await action()}
    finally{
      enrolling.current=false
      // No public transport may resume once marker is durable. Reopen through
      // protected host after enrollment; a pre-marker failed attempt may resume.
      if(active.current&&!store.ownerId&&store.getItem(PROTECTED_PAIR_CONFIG_KEY)===null)wakeups.wake(true)
    }
  },[store,stopPending,wakeups])
  const persistCloud = useCallback(
    (next) => {
      assertCurrent()
      saveCloudState(store, next)
      disk.current.cloud = JSON.stringify(next)
      cloudRef.current = next
      setCloud(next)
      return next
    },
    [store, assertCurrent],
  )

  const legacyRecoveryAllowed = useCallback(() => {
    try {
      return !localOnly && !store.ownerId && !syncFetch && !syncRouteActive &&
        active.current && store.getItem(PROTECTED_PAIR_CONFIG_KEY) === null &&
        legacyRecoveryEligible({config:cloudRef.current,document:documentRef.current,trustedEndpoint:TRUSTED_LEGACY_ENDPOINT})
    } catch { return false }
  },[localOnly,store,syncFetch,syncRouteActive])
  const getLegacyRecoveryCode = useCallback(() => {
    if (!legacyRecoveryAllowed() || enrolling.current) return ''
    try { assertCurrent() } catch { return '' }
    return legacyRecoveryCode({config:cloudRef.current,document:documentRef.current,trustedEndpoint:TRUSTED_LEGACY_ENDPOINT})
  },[legacyRecoveryAllowed,assertCurrent])
  const reconnectLegacy = useCallback(async code => {
    if (!legacyRecoveryAllowed() || cloudRef.current.roomKey || enrolling.current)
      throw Error('当前档案不能恢复原同步。')
    return runWhileCloudPaused(async () => {
      assertDocumentSafe()
      const config=cloudRef.current, before=documentRef.current
      const verified=await verifyLegacyReconnect({config,document:before,code,trustedEndpoint:TRUSTED_LEGACY_ENDPOINT})
      if (!legacyRecoveryAllowed() || documentRef.current!==before || cloudRef.current!==config)
        throw Error('本机档案已变化，请重新核对，原记录保留。')
      assertDocumentSafe()
      needsFullReconcile.current = true
      persistCloud(verified)
      setSync({status:'idle',message:''})
      return true
    })
  },[legacyRecoveryAllowed,runWhileCloudPaused,assertDocumentSafe,persistCloud])

  const commit = useCallback(
    (next, { fromSync = false, expectedDocument, onError } = {}) => {
      const fail = (message) => {
        if (onError) onError(message)
        else setNotice(message)
        return false
      }
      // 仅编辑已有记录的调用方启用：若同步已写入更新文档但 React 尚未重绘，
      // 不允许旧表单覆盖最新快照；普通记组与同步自身保持原行为。
      if (expectedDocument !== undefined && documentRef.current !== expectedDocument) {
        return fail('数据刚刚更新，请重新打开记录后再操作')
      }
      try {
        assertDocumentSafe()
        if (!fromSync) {
          // next 是调用方新构造的提交快照；保留其顶层引用以兼容连续编辑操作，
          // 内部版本只在这次落盘前补齐，不修改当前已保存快照。
          const prepared = prepareLocalCommit(documentRef.current, next, cloudRef.current.stamps)
          if (prepared !== next) Object.assign(next, prepared)
          // V4 uses its own verified row journal; old room pending metadata
          // has no meaning here and would accumulate indefinitely. Keep the
          // local tombstone and version stamping safety, not the legacy queue.
          if(accountSyncV4||localOnly){delete next._syncPending;delete next._syncVersions}
        }
        if(next.profiles.length!==documentRef.current.profiles.length||next.profiles.some(p=>!documentRef.current.profiles.some(old=>old.id===p.id)))invalidateGuestOrigin()
        disk.current.doc = commitDocument(store, next)
      } catch (error) {
        if (error?.name !== 'QuotaExceededError') recordUsage('storage_error')
        return fail(storageErrorText(error))
      }
      documentRef.current = next
      setSession((current) => ({ ...current, document: next, profileId: keepProfile(next, current) }))
      if (!fromSync) schedule.current()
      return true
    },
    [store, assertDocumentSafe, accountSyncV4, localOnly],
  )

  // 设备设置独立于训练文档；陈旧的嵌套替代/跳过记录不能和新设置盲目合并。
  const deviceDisk = useRef(undefined)
  if (deviceDisk.current === undefined) deviceDisk.current = store.getItem(DEVICE_KEY)
  const updateDevice = useCallback(
    (patch) => {
      try {
        if (store.getItem(DEVICE_KEY) !== deviceDisk.current) throw new Error('另一个页面已更新本机设置；本页操作已停止，请刷新后再试。')
        const next = commitDevice(store, deviceRef.current, patch)
        deviceDisk.current = JSON.stringify(next)
        deviceRef.current = next
        setSession((current) => ({ ...current, device: next }))
        return true
      } catch (error) {
        if (error?.name !== 'QuotaExceededError') recordUsage('storage_error')
        setNotice(storageErrorText(error))
        return false
      }
    },
    [store],
  )

  const switchProfile = useCallback(
    (id) => {
      if (updateDevice({ lastProfileId: id })) setSession((current) => ({ ...current, profileId: id }))
    },
    [updateDevice],
  )

  const disconnectCloud = useCallback(() => {
    try {
      const previous=cloudRef.current
      if(DEVICE_RECOVERY_ENABLED&&!store.ownerId&&!syncFetch){disableDeviceRecovery(store);setDeviceRecoveryCode('')}
      persistCloud({ ...previous, roomKey: '', offline: true, cursor: 0, lastPushAt: '', stamps: {} })
      if(isDeviceToken(previous.roomKey))void revokeDevice(previous).catch(()=>{})
      stopPending()
      setSync({ status: 'off', message: '' })
      return true
    } catch (error) {
      if (error?.name !== 'QuotaExceededError') recordUsage('storage_error')
      setNotice(storageErrorText(error))
      return false
    }
  }, [persistCloud, stopPending, store, syncFetch])

  const importText = useCallback(
    (text, { expectedDocument, expectedCloud } = {}) => {
      let writing = false
      try {
        if (expectedDocument !== undefined && documentRef.current !== expectedDocument) throw new Error('本机记录已更新，请重新核对备份后再恢复')
        if (expectedCloud && ['roomKey', 'endpoint', 'anonKey', 'offline'].some(key => cloudRef.current[key] !== expectedCloud[key])) throw new Error('同步设置已更新，请重新核对备份后再恢复')
        // 先拒绝无效备份，再持久停用同步，最后才写入；停用失败绝不能把新资料放进旧房间。
        parseBackup(text)
        writing = true
        assertDocumentSafe()
        invalidateGuestOrigin()
        if (!disconnectCloud()) return false
        assertCurrent()
        const next = replaceDocument(store, text)
        disk.current.doc = JSON.stringify(next)
        documentRef.current = next
        setSession((current) => ({ ...current, document: next, profileId: resolveProfileId(next, current.device), warning: '' }))
        setNotice('备份已恢复到本机；云同步保持关闭。')
        return true
      } catch (error) {
        if (writing && error?.name !== 'QuotaExceededError') recordUsage('storage_error')
        setNotice(storageErrorText(error))
        return false
      }
    },
    [store, assertCurrent, assertDocumentSafe, disconnectCloud],
  )

  const dismissWarning = useCallback(() => setSession((current) => ({ ...current, warning: '' })), [])

  const syncRunner = useMemo(() => createSyncRunner({
    snapshot: () => ({ config: cloudRef.current, document: documentRef.current, active: active.current, epoch: epoch.current }),
    run: async ({ config, document, epoch: startedEpoch }, runnerCtx) => {
      const controller = new AbortController()
      inFlight.current = controller
      let expectedConfig = config
      let expectedDocument = document
      const checkLive = () => {
        if (syncRouteActive && syncRouteActive() !== true) throw new Error('双人同步授权或访问方式已变化，未发送。')
        if (!active.current || epoch.current !== startedEpoch || cloudRef.current !== expectedConfig || documentRef.current !== expectedDocument) {
          throw new Error('本机数据或同步设置已变更，请重新同步')
        }
      }
      try {
        return await syncOnce({
          ...config,
          document,
          fullReconcile: needsFullReconcile.current,
          signal: controller.signal,
          onPulled: pulled => {
            assertDocumentSafe()
            checkLive()
            let nextDoc = expectedDocument
            if (pulled.changed && pulled.document !== documentRef.current) {
              if (!commit(pulled.document, { fromSync: true })) throw new Error('云同步数据未能保存到本机')
              nextDoc = pulled.document
            }
            const nextCloud = { ...cloudRef.current, ...pulled.progress }
            persistCloud(nextCloud)
            expectedConfig = nextCloud
            expectedDocument = nextDoc
            runnerCtx?.adoptSnapshot?.({ config: nextCloud, document: nextDoc })
          },
          fetchImpl: (url, options) => {
            assertDocumentSafe()
            checkLive()
            return syncFetch ? syncFetch(url, options) : globalThis.fetch(url, options)
          },
        })
      } finally {
        if (inFlight.current === controller) inFlight.current = null
      }
    },
    onStart: () => { wakeups.suspend(); setSync({ status: 'syncing', message: '' }) },
    apply: (result) => {
      if(syncRouteActive&&syncRouteActive()!==true)throw new Error('双人同步授权或访问方式已变化，未更新本机进度。')
      if (result.document !== documentRef.current && !commit(result.document, { fromSync: true })) throw new Error('云同步数据未能保存到本机')
      persistCloud({ ...cloudRef.current, ...result.progress })
      const hasConflicts = Boolean(result.conflicts?.length)
      const pendingLeft = Object.keys(result.document._syncPending || {}).length > 0
      if (result.fullReconciled && !pendingLeft) needsFullReconcile.current = false
      // 单条冲突已隔离保留本机原件；继续保持前台轮询，确保对方新增记录仍能自动到达。
      wakeups.succeeded()
      setSync({
        status: 'ok',
        message: hasConflicts
          ? '部分记录存在冲突已保留本机原件，其余记录已同步'
          : `已同步：上传 ${result.pushed} 条，下载 ${result.pulled} 条`,
      })
      if(onPairSyncReady && !pendingLeft && !hasConflicts) void Promise.resolve(onPairSyncReady(result.progress.cursor)).catch(()=>{})
      if(isDeviceToken(cloudRef.current.roomKey) && !pendingLeft && !hasConflicts){
        const token=cloudRef.current.roomKey
        const cursor=result.progress.cursor
        if(deviceReady.current.token!==token)deviceReady.current={token,cursor:-1,busy:false}
        const state=deviceReady.current
        if(cursor>state.cursor&&!state.busy){
          state.busy=true
          void reportDeviceReady(cloudRef.current,cursor)
            .then(ok=>{if(ok===true&&deviceReady.current.token===token)deviceReady.current.cursor=Math.max(deviceReady.current.cursor,cursor)})
            .catch(()=>{})
            .finally(()=>{if(deviceReady.current.token===token)deviceReady.current.busy=false})
        }
      }
    },
    onError: (error) => {
      setSync({ status: 'error', message: error.message })
      wakeups.failed(error)
    },
  }), [commit, persistCloud, assertDocumentSafe, wakeups, syncFetch, syncRouteActive, onPairSyncReady])
  requestRef.current = () => {
    if(localOnly||enrolling.current)return Promise.resolve(false)
    clearTimeout(timer.current)
    return syncRunner()
  }
  const syncNow = useCallback(() => wakeups.requestNow(), [wakeups])

  const scheduleSync = useCallback(() => {
    if (!active.current || enrolling.current || !cloudRef.current.roomKey) return
    clearTimeout(timer.current)
    wakeups.suspend()
    timer.current = setTimeout(() => wakeups.wake(true), 1500)
  }, [wakeups])
  schedule.current = scheduleSync

  /** 档案 / 自定义动作自身没有时间戳：改动后在这里记一笔，云同步才知道要推。 */
  const touch = useCallback(
    (kind, id) => {
      if(accountSyncV4||localOnly)return
      // 现有调用方仍可能在 commit 后调用 touch；新版提交已原子地保存版本，
      // 不再用另一个可能回拨的墙钟值覆盖它。
      if (documentRef.current._syncPending?.[stampKey(kind, id)]) return
      const current = cloudRef.current
      try {
        persistCloud({ ...current, stamps: { ...current.stamps, [stampKey(kind, id)]: isoNow() } })
      } catch (error) { setNotice(storageErrorText(error)) }
    },
    [persistCloud,accountSyncV4,localOnly],
  )

  useEffect(() => {
    active.current = true
    wakeups.wake(true)
    return () => {
      active.current = false
      stopPending()
    }
  }, [wakeups, stopPending])

  // 重连不受 5 秒成功冷却约束；只有普通切回前台才需防抖。
  // 在后台或断网期间不排队重复拉取，下一次可用事件自动补传并全量核对历史。
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') wakeups.wake()
      else wakeups.suspend()
    }
    const onOnline = () => {
      needsFullReconcile.current = true
      wakeups.wake(true)
    }
    const onOffline = () => wakeups.suspend()
    // A partner may add a set while both phones remain on the training
    // screen. A bounded, foreground-only periodic pull closes that gap.
    // The existing serial runner owns all merge/version/pending-write rules.
    const interval = setInterval(() => wakeups.poll(), FOREGROUND_SYNC_INTERVAL)
    document.addEventListener('visibilitychange', onVisibility)
    document.addEventListener('resume', onOnline)
    window.addEventListener('focus', onVisibility)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisibility)
      document.removeEventListener('resume', onOnline)
      window.removeEventListener('focus', onVisibility)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [wakeups])

  // Only a server-approved device proof may replace a legacy route. The
  // pending public display code is intentionally not a data credential.
  useEffect(()=>{
    if(!DEVICE_RECOVERY_ENABLED||localOnly||store.ownerId||syncFetch||syncRouteActive||accountSyncV4)return
    let cancelled=false,busy=false
    const ids=doc=>JSON.stringify(doc?.profiles?.map(p=>p.id).sort())
    const check=async()=>{
      if(cancelled||busy||!active.current||enrolling.current||isDeviceToken(cloudRef.current.roomKey)||document.visibilityState==='hidden'||navigator.onLine===false)return
      if(store.getItem(PROTECTED_PAIR_CONFIG_KEY)!==null||documentRef.current.profiles.length!==2)return
      busy=true
      try{
        const before=cloudRef.current,roster=ids(documentRef.current)
        const result=await checkDeviceRecovery({storage:store,config:before,document:documentRef.current})
        if(cancelled||!active.current||!result||ids(documentRef.current)!==roster||store.getItem(PROTECTED_PAIR_CONFIG_KEY)!==null)return
        if(result.state==='pending'){setDeviceRecoveryCode(result.code);return}
        if(result.state!=='approved')return
        await runWhileCloudPaused(async()=>{
          const live=cloudRef.current,proof=JSON.parse(store.getItem(DEVICE_RECOVERY_KEY)||'null')
          if(cancelled||!active.current||ids(documentRef.current)!==roster||store.getItem(PROTECTED_PAIR_CONFIG_KEY)!==null||
             normalizeCloudEndpoint(live.endpoint)!==normalizeCloudEndpoint(before.endpoint)||live.roomKey!==before.roomKey||live.offline!==before.offline||proof?.disabled===true||proof?.token!==result.config.roomKey)return
          assertDocumentSafe()
          needsFullReconcile.current=true
          deviceReady.current={token:'',cursor:-1,busy:false}
          persistCloud({...live,endpoint:result.config.endpoint,roomKey:result.config.roomKey,offline:false,cursor:0,lastPushAt:'',stamps:live.stamps||{}})
          setSync({status:'idle',message:''});setDeviceRecoveryCode('')
        })
      }catch{/* local use remains available; no synthetic authorization */}
      finally{busy=false}
    }
    void check();const timer=setInterval(check,10000)
    window.addEventListener('online',check);window.addEventListener('focus',check);document.addEventListener('visibilitychange',check);document.addEventListener('resume',check)
    return()=>{cancelled=true;clearInterval(timer);window.removeEventListener('online',check);window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',check);document.removeEventListener('resume',check)}
  },[localOnly,store,syncFetch,syncRouteActive,accountSyncV4,runWhileCloudPaused,assertDocumentSafe,persistCloud])

  // Only the original local pair. A newer device edit always wins.
  useEffect(() => {
    if (accountSyncV4 || store.ownerId || syncFetch || cloud.roomKey || session.warning ||
        session.recoveryRaw || session.document.profiles.length !== 2) return
    let cancelled = false
    const before = session.document
    async function applyRevision() {
      if (store.getItem(revisionKey) || store.getItem(PROTECTED_PAIR_CONFIG_KEY) !== null) return
      const after = await revisedWeeks(before)
      if (cancelled || before === after || before !== documentRef.current || cloudRef.current.roomKey ||
          enrolling.current || store.getItem(PROTECTED_PAIR_CONFIG_KEY) !== null) return
      if (commit(after, { expectedDocument: before })) {
        store.setItem(revisionKey, '1')
        setNotice('每周四练已更新，原计划已保留。')
      }
    }
    applyRevision().catch(() => { if (!cancelled) setNotice('请核对本机周计划，更新未能确认。') })
    return () => { cancelled = true }
  }, [accountSyncV4, store, syncFetch, cloud.roomKey, session.document, session.warning, session.recoveryRaw, commit])

  const value = useMemo(() => {
    const profiles = session.document.profiles
    return {
      ...session,
      profiles,
      profile: profiles.find((entry) => entry.id === session.profileId) || profiles[0],
      notice,
      setNotice,
      dismissWarning,
      commit,
      getCurrentDocument,
      updateDevice,
      switchProfile,
      importText,
      runWhileCloudPaused,
      cloud,
      sync,
      deviceRecoveryCode,
      syncNow,
      disconnectCloud,
      reconnectLegacy,
      getLegacyRecoveryCode,
      legacyRecoveryAvailable: legacyRecoveryAllowed(),
      touch,
    }
  }, [session, notice, dismissWarning, commit, getCurrentDocument, updateDevice, switchProfile, importText, runWhileCloudPaused, cloud, sync, deviceRecoveryCode, syncNow, disconnectCloud, reconnectLegacy, getLegacyRecoveryCode, legacyRecoveryAllowed, touch])

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore() {
  const value = useContext(StoreContext)
  if (!value) throw new Error('useStore 必须在 StoreProvider 内使用')
  return value
}
