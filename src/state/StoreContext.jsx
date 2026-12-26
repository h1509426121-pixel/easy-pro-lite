import { bindDocumentLegacyMovements } from '../core/movements.js'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { safeCloudEndpoint, validateCloudConfig } from '../core/cloudConfig.js'
import { CLOUD_KEY, createSyncRunner, loadCloudState, prepareLocalCommit, roomKeyFromPassphrase, saveCloudState, stampKey, syncOnce } from '../core/cloudSync.js'
import { createSyncWakeups } from '../core/syncWakeups.js'
import { STORE_KEY, DEVICE_KEY, preserveRecoveryRaw } from '../core/store.js'
import { parseBackup } from '../core/schema.js'
import { isoNow } from '../core/date.js'
import { GUEST_ORIGIN_KEY } from '../core/freshOnboarding.js'
import { PROTECTED_PAIR_CONFIG_KEY } from '../core/protectedPairConfig.js'
import { commitDevice, commitDocument, openSession, replaceDocument, resolveProfileId, storageErrorText } from './session.js'

const StoreContext = createContext(null)
const ENV = import.meta.env || {}

// 公开连接默认值：预置后安装即可用、双机自动同步；同步设置仍支持在高级设置里切回纯本机或换自定义口令。
const PUBLIC_ENDPOINT = 'https://imamiqvdqyhhxbzabnao.supabase.co'
const PUBLIC_ANON_KEY = 'sb_publishable_fHXqlbBUM2WFbl2mHdja6w_AqmoT0bW'
const PUBLIC_ROOM_KEY = 'b8e4f1a9c3d7e2064f9a1b5c8d3e7a24'

const withEnvDefaults = (cloud) => ({
  ...cloud,
  endpoint: cloud.endpoint || ENV.VITE_SUPABASE_URL || PUBLIC_ENDPOINT,
  anonKey: cloud.anonKey || ENV.VITE_SUPABASE_ANON_KEY || PUBLIC_ANON_KEY,
  roomKey: cloud.offline ? '' : cloud.roomKey || '',
})

const sameCloudScope = (left, right) => ['roomKey', 'endpoint', 'anonKey', 'offline'].every(key => left[key] === right[key])

const keepProfile = (document, { profileId, device }) =>
  document.profiles.some((profile) => profile.id === profileId) ? profileId : resolveProfileId(document, device)

/** 全局状态：文档与设备设置。每次操作都经 saveDocument / saveDevice 同步落盘并回读校验，失败时给出提示而不是假装成功。 */
export function StoreProvider({ storage, children, syncFetch, syncRouteActive }) {
  const store = storage || globalThis.localStorage
  const [session, setSession] = useState(() => openSession(store))
  const [notice, setNotice] = useState('')
  const [cloud, setCloud] = useState(() => withEnvDefaults(loadCloudState(store)))
  const [sync, setSync] = useState({ status: cloud.roomKey ? 'idle' : 'off', message: '' })

  bindDocumentLegacyMovements(session.document)
  const documentRef = useRef(session.document)
  const deviceRef = useRef(session.device)
  const cloudRef = useRef(cloud)
  const timer = useRef(0)
  const schedule = useRef(() => {})
  const active = useRef(true)
  const epoch = useRef(0)
  const requestRef = useRef(() => {})
  const enrolling=useRef(false)
  const wakeups = useMemo(() => createSyncWakeups({
    enabled: () => active.current && !enrolling.current && Boolean(cloudRef.current.roomKey),
    available: () => globalThis.document?.visibilityState !== 'hidden' && globalThis.navigator?.onLine !== false,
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
  const inFlight = useRef(null)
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
        }
        if(next.profiles.length!==documentRef.current.profiles.length||next.profiles.some(p=>!documentRef.current.profiles.some(old=>old.id===p.id)))invalidateGuestOrigin()
        disk.current.doc = commitDocument(store, next)
      } catch (error) {
        return fail(storageErrorText(error))
      }
      documentRef.current = next
      setSession((current) => ({ ...current, document: next, profileId: keepProfile(next, current) }))
      if (!fromSync) schedule.current()
      return true
    },
    [store, assertDocumentSafe],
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
      persistCloud({ ...cloudRef.current, roomKey: '', offline: true, cursor: 0, lastPushAt: '', stamps: {} })
      stopPending()
      setSync({ status: 'off', message: '' })
      return true
    } catch (error) {
      setNotice(storageErrorText(error))
      return false
    }
  }, [persistCloud, stopPending])

  const importText = useCallback(
    (text, { expectedDocument, expectedCloud } = {}) => {
      try {
        if (expectedDocument !== undefined && documentRef.current !== expectedDocument) throw new Error('本机记录已更新，请重新核对备份后再恢复')
        if (expectedCloud && ['roomKey', 'endpoint', 'anonKey', 'offline'].some(key => cloudRef.current[key] !== expectedCloud[key])) throw new Error('同步设置已更新，请重新核对备份后再恢复')
        // 先拒绝无效备份，再持久停用同步，最后才写入；停用失败绝不能把新资料放进旧房间。
        parseBackup(text)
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
        setNotice(storageErrorText(error))
        return false
      }
    },
    [store, assertCurrent, assertDocumentSafe, disconnectCloud],
  )

  const dismissWarning = useCallback(() => setSession((current) => ({ ...current, warning: '' })), [])

  const syncRunner = useMemo(() => createSyncRunner({
    snapshot: () => ({ config: cloudRef.current, document: documentRef.current, active: active.current, epoch: epoch.current }),
    run: async ({ config, document, epoch: startedEpoch }) => {
      const controller = new AbortController()
      inFlight.current = controller
      try {
        return await syncOnce({ ...config, document, signal: controller.signal, fetchImpl: (url, options) => {
          assertDocumentSafe()
          if(syncRouteActive&&syncRouteActive()!==true)throw new Error('双人同步授权或访问方式已变化，未发送。')
          if (!active.current || epoch.current !== startedEpoch || cloudRef.current !== config || documentRef.current !== document) throw new Error('本机数据或同步设置已变更，请重新同步')
          return syncFetch ? syncFetch(url, options) : globalThis.fetch(url, options)
        } })
      } finally {
        if (inFlight.current === controller) inFlight.current = null
      }
    },
    onStart: () => { wakeups.suspend(); setSync({ status: 'syncing', message: '' }) },
    apply: (result) => {
      if(syncRouteActive&&syncRouteActive()!==true)throw new Error('双人同步授权或访问方式已变化，未更新本机进度。')
      if (result.changed && !commit(result.document, { fromSync: true })) throw new Error('云同步数据未能保存到本机')
      persistCloud({ ...cloudRef.current, ...result.progress })
      wakeups.succeeded()
      setSync({ status: 'ok', message: `已同步：上传 ${result.pushed} 条，下载 ${result.pulled} 条` })
    },
    onError: (error) => {
      setSync({ status: 'error', message: error.message })
      wakeups.failed(error)
    },
  }), [commit, persistCloud, assertDocumentSafe, wakeups, syncFetch, syncRouteActive])
  requestRef.current = () => {
    if(enrolling.current)return Promise.resolve(false)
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

  const assertCloudConsent = useCallback(({ expectedDocument, expectedCloud } = {}) => {
    if ((expectedDocument !== undefined && documentRef.current !== expectedDocument)
      || (expectedCloud && !sameCloudScope(expectedCloud, cloudRef.current))) {
      throw new Error('同步设置或本机数据已变更，请重新确认')
    }
  }, [])
  const activateCloud = useCallback((target, confirmMigration, expected) => {
    assertCurrent()
    assertCloudConsent(expected)
    const current = cloudRef.current
    if(!store.ownerId&&store.getItem(GUEST_ORIGIN_KEY)!==null&&!current.roomKey)throw new Error('新档案不加入旧共享空间。')
    if (!target.endpoint || !target.anonKey || !target.roomKey) throw new Error('请先填写同步地址、密钥及口令')
    const error = validateCloudConfig(target)
    if (error) throw new Error(error)
    const sameRoom = !current.offline && current.roomKey === target.roomKey &&
      current.endpoint === target.endpoint && current.anonKey === target.anonKey
    // 连回原空间也可能上传本机新建或恢复的数据；不依赖 UI 的确认检查，默认阻止。
    if (!sameRoom && confirmMigration !== true) {
      setNotice('连接新空间会合并本机数据，请先导出备份并明确确认。')
      return false
    }
    invalidateGuestOrigin()
    persistCloud({ ...current, ...target, offline: false,
      cursor: sameRoom ? current.cursor : 0, lastPushAt: sameRoom ? current.lastPushAt : '',
      stamps: sameRoom ? current.stamps : {},
    })
    if (!sameRoom) stopPending()
    setNotice('')
    syncNow()
    return true
  }, [assertCurrent, assertCloudConsent, persistCloud, stopPending, syncNow])

  const connectCloud = useCallback(async ({ endpoint, anonKey, passphrase, keep = false, confirmMigration = false, expectedDocument, expectedCloud }) => {
    try {
      assertCloudConsent({ expectedDocument, expectedCloud })
      const before = cloudRef.current, doc = documentRef.current
      const roomKey = passphrase.trim() ? await roomKeyFromPassphrase(passphrase) : keep ? before.roomKey : ''
      // Rebind after asynchronous hashing. Ordinary cursor/receipt updates in
      // the same scope are not a change to what the person approved.
      return activateCloud({ endpoint: endpoint.trim(), anonKey: anonKey.trim(), roomKey }, confirmMigration, { expectedDocument: doc, expectedCloud: before })
    } catch (error) {
      setNotice(storageErrorText(error))
      return false
    }
  }, [activateCloud, assertCloudConsent])

  const enableDefaultCloud = useCallback(({ confirmMigration = false, expectedDocument, expectedCloud } = {}) => {
    try {
      return activateCloud({
        endpoint: ENV.VITE_SUPABASE_URL || PUBLIC_ENDPOINT,
        anonKey: ENV.VITE_SUPABASE_ANON_KEY || PUBLIC_ANON_KEY,
        roomKey: ENV.VITE_SYNC_ROOM_KEY || PUBLIC_ROOM_KEY,
      }, confirmMigration, { expectedDocument, expectedCloud })
    } catch (error) {
      setNotice(storageErrorText(error))
      return false
    }
  }, [activateCloud])

  /** 档案 / 自定义动作自身没有时间戳：改动后在这里记一笔，云同步才知道要推。 */
  const touch = useCallback(
    (kind, id) => {
      // 现有调用方仍可能在 commit 后调用 touch；新版提交已原子地保存版本，
      // 不再用另一个可能回拨的墙钟值覆盖它。
      if (documentRef.current._syncPending?.[stampKey(kind, id)]) return
      const current = cloudRef.current
      try {
        persistCloud({ ...current, stamps: { ...current.stamps, [stampKey(kind, id)]: isoNow() } })
      } catch (error) { setNotice(storageErrorText(error)) }
    },
    [persistCloud],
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
  // 在后台或断网期间不排队重复拉取，下一次可用事件自动补传。
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') wakeups.wake()
      else wakeups.suspend()
    }
    const onOnline = () => wakeups.wake(true)
    const onOffline = () => wakeups.suspend()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [wakeups])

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
      updateDevice,
      switchProfile,
      importText,
      runWhileCloudPaused,
      cloud,
      // Only the legacy built-in room is known to be shared with other installations.
      // An environment-configured private room must not get this label just for using defaults.
      isDefaultShared: cloud.roomKey === PUBLIC_ROOM_KEY && Boolean(safeCloudEndpoint(cloud.endpoint))
        && new URL(cloud.endpoint).href.replace(/\/+$/, '') === PUBLIC_ENDPOINT,
      sync,
      syncNow,
      connectCloud,
      enableDefaultCloud,
      disconnectCloud,
      touch,
    }
  }, [session, notice, dismissWarning, commit, updateDevice, switchProfile, importText, runWhileCloudPaused, cloud, sync, syncNow, connectCloud, enableDefaultCloud, disconnectCloud, touch])

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore() {
  const value = useContext(StoreContext)
  if (!value) throw new Error('useStore 必须在 StoreProvider 内使用')
  return value
}
