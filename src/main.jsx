import { Component, StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

import FreshOnboarding from './components/FreshOnboarding.jsx'
import { isFreshInstall, persistFreshProfile, restoreFreshBackup } from './core/freshOnboarding.js'
import FormalBuddyHost from './components/FormalBuddyHost.jsx'
import {ACCOUNT_PARTNER_V2_ENABLED,ACCOUNT_USERNAME_V4_ENABLED} from './core/accountPartnerV2.js'
import {ACCOUNT_AUTO_SYNC_ENABLED} from './core/accountAutoSync.js'
import {FRIEND_TRIAL_ENABLED,markTrialGuest} from './core/trialGuest.js'
import {accountEntryV4} from './core/accountEntryV4.js'
import './styles.css'
import './ux-onboarding.css'
import { singleWriterPage, guardStorage, StorageAccessError } from './core/singleWriter.js'
import { STORE_KEY, BACKUP_KEY, DEVICE_KEY, CORRUPT_KEY } from './core/store.js'
import { CLOUD_KEY } from './core/cloudSync.js'
import { canResumeExistingKeylessPair, resumeExistingKeylessPair } from './core/protectedPairEnrollment.js'
import { createUpgradeRescue, ensureUpgradeSnapshot } from './core/upgradeSnapshot.js'
import { version } from '../package.json'
import { RecoveryRawActions } from './components/RecoveryExport.jsx'
import { installSystemBars } from './hooks/systemBars.js'

installSystemBars()

const root = createRoot(document.getElementById('root'))
let locks
try { locks = navigator.locks } catch { /* unsupported in this environment */ }
// A protective gate is an intentionally rendered first screen, not an OTA boot failure.
// Send native readiness only after React committed it, without initializing the writable store.
function GateMessage({ title, detail, action, label }) {
  useEffect(() => { window.EasyProShell?.markReady?.() }, [])
  return <main className="boot boot-gate"><section className="boot-gate-content stack">
    <h1 className="t-title">{title}</h1><p className="t-body">{detail}</p>
    <button type="button" className="btn btn-primary" onClick={action}>{label}</button>
  </section></main>
}

// Failed checkpoint leaves the app writer and sync host unmounted. Explicit
// export only; no rescue UI operation alters the current or historical copy.
function UpgradeRecoveryGate({ loadRescue }) {
  useEffect(() => { window.EasyProShell?.markReady?.() }, [])
  const [rescue,setRescue]=useState(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const prepare=async()=>{
    if(busy)return
    setBusy(true);setError('');setRescue(null)
    try {setRescue(await loadRescue())}
    catch {setError('暂时无法完整读取本机记录。请保留原数据，检查设备存储后重试。')}
    finally {setBusy(false)}
  }
  return <main className="boot boot-gate"><section className="boot-gate-content stack">
    <h1 className="t-title">本机备份未完成</h1>
    <p>原训练数据仍保留，暂未启动同步或写入。请勿清除应用数据。</p>
    <button type="button" className="btn btn-primary" onClick={()=>window.location.reload()}>重新检查</button>
    <button type="button" className="btn btn-ghost" disabled={busy} onClick={prepare}>{busy?'正在读取…':'查看可导出的备份'}</button>
    {error&&<p role="status" className="error">{error}</p>}
    {rescue&&<>
      {rescue.hasLocalData&&<>
        <p className="t-sub">救援原件是当前本机旧档与历史备份中可核对的本机部分，不能直接导入。</p>
        <RecoveryRawActions text={rescue.raw} label="导出救援原件" filename="easy-pro-upgrade-rescue.json"
          mimeType="application/json" rawLabel="救援原件文本" />
      </>}
      {rescue.accountDataExcluded&&<p className="t-sub">个人账号档案未导出，原备份仍保留。应用恢复正常后，请登录本人账号，再使用账号备份与恢复。</p>}
      {(rescue.historyUnavailable||rescue.skippedSnapshots>0||rescue.historyWithheld)&&<p className="t-sub">部分历史备份暂时无法核对，原件未删除。救援文件已保留当前可读数据。</p>}
      {rescue.readable&&<>
        <p className="t-sub">已核对完整的本机训练文件，可在应用恢复正常后使用「从文件恢复」手动选择。不会自动覆盖现有记录。</p>
        <RecoveryRawActions text={rescue.readable} label="导出可恢复训练文件" filename="easy-pro-training-backup.json"
          mimeType="application/json" rawLabel="训练备份文本" />
      </>}
      {rescue.history.length>0&&<details>
        <summary>已核对的历史训练文件</summary>
        <div className="stack">
          <p className="t-sub">历史文件不含之后新增的记录。请核对组数后再决定是否从文件恢复。</p>
          {rescue.history.map(item=><section key={item.key} className="stack">
            <p>{item.key.split('@')[0]} · {item.groups} 组 · {item.createdAt.slice(0,10)}</p>
            <RecoveryRawActions text={item.raw} label={`导出这份历史文件（${item.groups}组）`}
              filename={`easy-pro-training-backup-${item.key}.json`} mimeType="application/json" rawLabel="历史训练备份文本" />
          </section>)}
        </div>
      </details>}
    </>}
  </section></main>
}

function PairResumeGate(){
  useEffect(()=>{window.EasyProShell?.markReady?.()},[])
  return <main className="boot boot-gate"><section className="boot-gate-content stack" role="status"><h1 className="t-title">正在打开训练记录</h1><p className="t-sub">正在核对本机数据，请稍候。</p></section></main>
}
function StorageAccessGate() {
  return <GateMessage title="无法访问本机存储"
    detail="训练数据暂时无法读取，本页不会写入或同步。请允许应用或浏览器访问本机存储后重新检查，不要清除本站或应用数据。"
    action={() => window.location.reload()} label="重新检查" />
}

// If reads become unavailable between preflight and the first React render,
// still display the storage gate. Other programming errors are not swallowed.
class StorageAccessBoundary extends Component {
  state = { error: null }
  static getDerivedStateFromError(error) { return { error } }
  render() {
    const { error } = this.state
    if (error instanceof StorageAccessError) return <StorageAccessGate />
    if (error) throw error
    return this.props.children
  }
}

const gate = singleWriterPage({
  locks,
  onStart: async canWrite => {
    let storage, fresh, listKeys
    try {
      // Read-only access check under the exclusive writer permission, before
      // StoreProvider can initialize/snapshot data or schedule a cloud request.
      const nativeStorage = window.localStorage
      storage = guardStorage(nativeStorage, canWrite)
      listKeys = () => {
        if (!canWrite()) throw new Error('本页已结束写入，请重新打开。')
        return Array.from({ length: nativeStorage.length }, (_, index) => nativeStorage.key(index))
      }
      for (const key of [STORE_KEY, BACKUP_KEY, DEVICE_KEY, CLOUD_KEY, CORRUPT_KEY]) storage.getItem(key)
      fresh = isFreshInstall(storage, listKeys)
    } catch {
      // This catch covers storage acquisition/read only, never arbitrary UI.
      root.render(<StorageAccessGate />)
      return
    }
    // Official update only: the exclusive writer lock is already held.
    // Do this before StoreProvider normalizes data, rotates .bak, or starts sync.
    if (import.meta.env.VITE_EASY_FRIEND_RELEASE === 'true' && !fresh) {
      // Vite's dev server has no immutable deployment artifact. Do not
      // accept a missing build marker in a production bundle.
      const buildId=import.meta.env.DEV?'0000000000000000':document.querySelector('meta[name=easy-pro-upgrade-build]')?.content
      const options={store:storage,listKeys,version,buildId,canWrite}
      try {
        await ensureUpgradeSnapshot(options)
      } catch {
        if (canWrite()) root.render(<UpgradeRecoveryGate loadRescue={()=>createUpgradeRescue(options)} />)
        return
      }
      if(!canWrite())return
    }
    // A valid, retained account session may resume the exact original pair
    // without an interactive login. Never invent credentials from local IDs.
    // A native OTA watchdog only needs a safe committed startup frame; the
    // usual local experience continues when the route cannot be authenticated.
    if(!fresh && canResumeExistingKeylessPair(storage) && navigator.onLine !== false) {
      root.render(<PairResumeGate />)
      await resumeExistingKeylessPair({storage})
      if(!canWrite())return
    }
    const renderApp = (initialPlanIntent, accountEntry = false) => root.render(
      <StorageAccessBoundary>
        <StrictMode>
          <FormalBuddyHost storage={storage} enabled={ACCOUNT_PARTNER_V2_ENABLED} initialPlanIntent={initialPlanIntent} accountEntry={accountEntry}
            onLegacyRestore={fresh ? text=>{restoreFreshBackup(storage,text,listKeys,true);renderApp()} : undefined}/>
        </StrictMode>
      </StorageAccessBoundary>,
    )
    if (fresh&&FRIEND_TRIAL_ENABLED) {
      try { markTrialGuest(storage,persistFreshProfile(storage,'我',listKeys));renderApp() } catch { root.render(<StorageAccessGate />) }
    } else if (accountEntryV4(storage,fresh,ACCOUNT_PARTNER_V2_ENABLED&&ACCOUNT_USERNAME_V4_ENABLED&&ACCOUNT_AUTO_SYNC_ENABLED)) {
      renderApp(undefined,true)
    } else if (fresh) {
      root.render(<StorageAccessBoundary><StrictMode><FreshOnboarding onSubmit={(name,intent) => {
        persistFreshProfile(storage, name, listKeys)
        renderApp(intent)
      }} onRestore={text => {
        restoreFreshBackup(storage, text, listKeys, true)
        renderApp()
      }} /></StrictMode></StorageAccessBoundary>)
    } else renderApp()
  },
  onState: state => {
    const unsupported = state === 'unsupported'
    const title = unsupported ? '此浏览器仅支持单页使用' : state === 'busy' ? '已在另一个页面打开' : '暂时无法取得写入权限'
    const detail = unsupported ? '请先关闭所有其他 Easy Pro 页面，避免同时记录时互相覆盖。' :
      state === 'busy' ? '请回到原页面记录。要改用这一页，请先保存并关闭原页面，再重新检查。本页尚未修改或同步数据。' : '请刷新重试，或改用支持 Web Locks 的浏览器。本页尚未修改数据。'
    root.render(<GateMessage title={title} detail={detail}
      action={unsupported ? gate.continueLegacy : gate.check} label={unsupported ? '我已关闭其他页面，继续' : '重新检查'} />)
  },
  onStop: () => root.unmount(),
})
window.addEventListener('pagehide', () => gate.dispose(), { once: true })
// Frozen JS from a restored back/forward entry must never reuse its old permission.
window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload() })
void gate.check()
