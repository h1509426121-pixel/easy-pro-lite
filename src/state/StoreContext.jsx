import { bindLegacyMovements } from '../core/movements.js'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { createSyncRunner, loadCloudState, roomKeyFromPassphrase, saveCloudState, stampKey, syncOnce } from '../core/cloudSync.js'
import { isoNow } from '../core/date.js'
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
  roomKey: cloud.offline ? '' : cloud.roomKey || ENV.VITE_SYNC_ROOM_KEY || PUBLIC_ROOM_KEY,
})

const keepProfile = (document, { profileId, device }) =>
  document.profiles.some((profile) => profile.id === profileId) ? profileId : resolveProfileId(document, device)

/** 全局状态：文档与设备设置。每次操作都经 saveDocument / saveDevice 同步落盘并回读校验，失败时给出提示而不是假装成功。 */
export function StoreProvider({ storage, children }) {
  const store = storage || globalThis.localStorage
  const [session, setSession] = useState(() => openSession(store))
  const [notice, setNotice] = useState('')
  const [cloud, setCloud] = useState(() => withEnvDefaults(loadCloudState(store)))
  const [sync, setSync] = useState({ status: cloud.roomKey ? 'idle' : 'off', message: '' })

  bindLegacyMovements(session.document.movements)
  const documentRef = useRef(session.document)
  const deviceRef = useRef(session.device)
  const cloudRef = useRef(cloud)
  const timer = useRef(0)
  const schedule = useRef(() => {})
  /** 上一次同步结束的时刻：切回前台 / 恢复联网时用它做 5 秒冷却，避免来回切屏反复拉。 */
  const lastSyncAt = useRef(0)
  documentRef.current = session.document
  deviceRef.current = session.device
  cloudRef.current = cloud

  const persistCloud = useCallback(
    (next) => {
      saveCloudState(store, next)
      cloudRef.current = next
      setCloud(next)
      return next
    },
    [store],
  )

  const commit = useCallback(
    (next, { fromSync = false, expectedDocument } = {}) => {
      // 仅编辑已有记录的调用方启用：若同步已写入更新文档但 React 尚未重绘，
      // 不允许旧表单覆盖最新快照；普通记组与同步自身保持原行为。
      if (expectedDocument !== undefined && documentRef.current !== expectedDocument) {
        setNotice('数据刚刚更新，请重新打开记录后再操作')
        return false
      }
      try {
        commitDocument(store, next)
      } catch (error) {
        setNotice(storageErrorText(error))
        return false
      }
      documentRef.current = next
      setSession((current) => ({ ...current, document: next, profileId: keepProfile(next, current) }))
      if (!fromSync) schedule.current()
      return true
    },
    [store],
  )

  const updateDevice = useCallback(
    (patch) => {
      try {
        const next = commitDevice(store, deviceRef.current, patch)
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

  const importText = useCallback(
    (text) => {
      try {
        const next = replaceDocument(store, text)
        documentRef.current = next
        setSession((current) => ({ ...current, document: next, profileId: resolveProfileId(next, current.device), warning: '' }))
        schedule.current()
        return true
      } catch (error) {
        setNotice(storageErrorText(error))
        return false
      }
    },
    [store],
  )

  const dismissWarning = useCallback(() => setSession((current) => ({ ...current, warning: '' })), [])

  const syncRunner = useMemo(() => createSyncRunner({
    snapshot: () => ({ config: cloudRef.current, document: documentRef.current }),
    run: ({ config, document }) => syncOnce({ ...config, document }),
    onStart: () => setSync({ status: 'syncing', message: '' }),
    apply: (result) => {
      if (result.changed && !commit(result.document, { fromSync: true })) throw new Error('云同步数据未能保存到本机')
      persistCloud({ ...cloudRef.current, ...result.progress })
      setSync({ status: 'ok', message: `已同步：上传 ${result.pushed} 条，下载 ${result.pulled} 条` })
    },
    onError: (error) => setSync({ status: 'error', message: error.message }),
    onFinish: () => { lastSyncAt.current = Date.now() },
  }), [commit, persistCloud])
  const syncNow = useCallback(() => syncRunner(), [syncRunner])

  const scheduleSync = useCallback(() => {
    if (!cloudRef.current.roomKey) return
    clearTimeout(timer.current)
    timer.current = setTimeout(syncNow, 1500)
  }, [syncNow])
  schedule.current = scheduleSync

  const connectCloud = useCallback(
    async ({ endpoint, anonKey, passphrase, keep = false }) => {
      try {
        const roomKey = passphrase.trim() ? await roomKeyFromPassphrase(passphrase) : keep ? cloudRef.current.roomKey : ''
        if (!roomKey) {
          setNotice('请先填写同步口令')
          return false
        }
        const current = cloudRef.current
        const sameRoom = current.roomKey === roomKey && current.endpoint === endpoint.trim() && current.anonKey === anonKey.trim()
        persistCloud({
          ...current,
          endpoint: endpoint.trim(),
          anonKey: anonKey.trim(),
          roomKey,
          offline: false,
          cursor: sameRoom ? current.cursor : 0,
          lastPushAt: sameRoom ? current.lastPushAt : '',
          stamps: current.stamps,
        })
        setNotice('')
        syncNow()
        return true
      } catch (error) {
        setNotice(storageErrorText(error))
        return false
      }
    },
    [persistCloud, syncNow],
  )

  const enableDefaultCloud = useCallback(() => {
    const current = cloudRef.current
    const endpoint = current.endpoint || ENV.VITE_SUPABASE_URL || PUBLIC_ENDPOINT
    const anonKey = current.anonKey || ENV.VITE_SUPABASE_ANON_KEY || PUBLIC_ANON_KEY
    const roomKey = ENV.VITE_SYNC_ROOM_KEY || PUBLIC_ROOM_KEY
    const sameRoom = current.roomKey === roomKey
    persistCloud({
      ...current,
      endpoint,
      anonKey,
      roomKey,
      offline: false,
      cursor: sameRoom ? current.cursor : 0,
      lastPushAt: sameRoom ? current.lastPushAt : '',
      stamps: current.stamps,
    })
    setNotice('')
    syncNow()
  }, [persistCloud, syncNow])

  const disconnectCloud = useCallback(() => {
    persistCloud({ ...cloudRef.current, roomKey: '', offline: true, cursor: 0, lastPushAt: '' })
    setSync({ status: 'off', message: '' })
  }, [persistCloud])

  /** 档案 / 自定义动作自身没有时间戳：改动后在这里记一笔，云同步才知道要推。 */
  const touch = useCallback(
    (kind, id) => {
      const current = cloudRef.current
      persistCloud({ ...current, stamps: { ...current.stamps, [stampKey(kind, id)]: isoNow() } })
    },
    [persistCloud],
  )

  useEffect(() => {
    if (cloudRef.current.roomKey) syncNow()
    return () => clearTimeout(timer.current)
  }, [syncNow])

  // 切回前台 / 恢复联网时静默拉一次远端：两台设备轮流记时，回来就能看到对方刚记的组。
  // 只在已启用云同步、且距上次同步结束超过 5 秒时触发；状态与失败提示仍走现有逻辑，不弹多余弹窗。
  useEffect(() => {
    const wake = () => {
      if (!cloudRef.current.roomKey) return
      if (Date.now() - lastSyncAt.current < 5000) return
      syncNow()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') wake()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', wake)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', wake)
    }
  }, [syncNow])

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
      cloud,
      sync,
      syncNow,
      connectCloud,
      enableDefaultCloud,
      disconnectCloud,
      touch,
    }
  }, [session, notice, dismissWarning, commit, updateDevice, switchProfile, importText, cloud, sync, syncNow, connectCloud, enableDefaultCloud, disconnectCloud, touch])

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore() {
  const value = useContext(StoreContext)
  if (!value) throw new Error('useStore 必须在 StoreProvider 内使用')
  return value
}
