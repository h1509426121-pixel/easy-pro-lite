import { nicknameError } from '../core/freshOnboarding.js'
import { FRIEND_TRIAL_STAGE2_ENABLED } from '../core/friendTrialPhase.js'
import { useEffect, useRef, useState } from 'react'

import { version } from '../../package.json'
import '../ux-settings.css'
import Icon from '../components/Icon.jsx'
import ChipGroup from '../components/ChipGroup.jsx'
import PickerSheet from '../components/PickerSheet.jsx'
import UpdateCard from '../components/UpdateCard.jsx'
import TrainingBuddies, { buddyRows } from '../components/TrainingBuddies.jsx'
import ProtectedPairEnrollment from '../components/ProtectedPairEnrollment.jsx'
import { SIMPLE_SHARING_UI } from '../core/sharingUiPolicy.js'
import FreshOnboarding from '../components/FreshOnboarding.jsx'
import PrivateBackupPanel from '../components/PrivateBackupPanel.jsx'
import AccountBackupRestore from '../components/AccountBackupRestore.jsx'
import ExperiencePanel from '../components/ExperiencePanel.jsx'
import { sendFeedback } from '../core/experienceTransport.js'
import { readUsageSharing, setUsageSharing, markUsageNoticeShown } from '../core/experienceMetrics.js'
import { RecoveryHistoryButton } from '../components/RecoveryExport.jsx'
import { Drawer } from '../components/Sheet.jsx'
import { syncErrorText, syncSummary } from '../components/syncText.js'
import { ExportRow, RecordSummary } from '../components/LocalFiles.jsx'
import { orphanRecoveryMessage } from '../core/orphanRecovery.js'
import { countProfileRecords, parseBackup, withProfile, withoutProfile } from '../core/schema.js'
import { createBackupSelection } from '../core/backupSelection.js'
import { addProfile } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'

const THEMES = [
  ['system', '跟随系统'],
  ['light', '浅色'],
  ['dark', '深色'],
]
const VIEWS = { profiles: '训练人管理', buddies: '训练搭子', sync: '数据与同步', backup: '账号与备份', feedback: '反馈建议', about: '关于 Easy Pro', recovery: '恢复原同步' }


// 不能只比较记录数量：同步可能在同一数量下更换或修改了某一组。仅比较真正会被删除的行，避免另一位训练人的普通变动干扰本次确认。
const profileDeleteSignature = (document, id) => JSON.stringify([
  document.profiles.filter(row => row.id === id),
  ...['sets', 'sports', 'bodyStats', 'plans'].map(key => document[key].filter(row => row.profileId === id)),
].map(rows => rows.map(row => JSON.stringify(row)).sort()))
const cloudScopeChanged = (before, current) => ['roomKey', 'endpoint', 'anonKey', 'offline'].some(key => before[key] !== current[key])

/** 设置抽屉：主列表只放单行入口与状态摘要，低频操作进二级子视图；系统返回键先退回主列表。 */
export default function SettingsDrawer({ open, onClose, layers, formalAccount, onAccountBackup, buddyService, initialSettingsView, simplifiedSharing = SIMPLE_SHARING_UI }) {
  const { document, device, profile, commit, updateDevice, switchProfile, importText, touch, cloud, sync, deviceRecoveryCode, syncNow, disconnectCloud, reconnectLegacy, getLegacyRecoveryCode, legacyRecoveryAvailable } = useStore()
  // Stage2 changes only independent friend-trial profiles, never the original pair.
  const simple = Boolean(simplifiedSharing)
  const stage2Settings = !simple && FRIEND_TRIAL_STAGE2_ENABLED && Boolean(buddyService?.friendTrialGuest || buddyService?.friendTrialAccount || buddyService?.guestArchive) && profile.gymMode === 'generic' && !buddyService?.protectedPair
  // Old local/shared use stays exactly the same; this status is descriptive,
  // not a remote grant or an account binding.
  const legacyCollaboration = Boolean(buddyService?.enabled && !buddyService.account && document.profiles.length > 1)
  const activeBuddies = Boolean(buddyService?.account && !buddyService.blocked && !buddyService.bindingRequired && buddyService.recordClient && buddyRows(buddyService.partners).length)
  const buddyStatus = legacyCollaboration ? (buddyService?.legacyUnknown ? '待核对' : buddyService?.blocked ? '共享中' : '本机协作') : activeBuddies ? '已开启' : '未开启'
  // Local-only users never activate or create a legacy sharing space.
  // Existing configured users retain sync status, manual sync, and an explicit stop.
  const legacyUnknown = Boolean(buddyService?.legacyUnknown)
  const legacyConfigured = typeof cloud.roomKey === 'string' && Boolean(cloud.roomKey)
  const showLegacySync = !formalAccount && (legacyConfigured || legacyUnknown)
  const preservePairRoster = simple && legacyCollaboration && (showLegacySync || Boolean(buddyService?.onEnrollPair))
  const canRecoverLegacy = legacyCollaboration && legacyRecoveryAvailable && !formalAccount && !buddyService?.protectedPair && !legacyUnknown && !legacyConfigured && !buddyService?.guestArchive
  const canCopyLegacy = legacyCollaboration && legacyRecoveryAvailable && !formalAccount && !buddyService?.protectedPair && !legacyUnknown && legacyConfigured && /^(?:[0-9a-fA-F]{32}|[0-9a-fA-F]{64})$/.test(cloud.roomKey)
  const [recoverCode,setRecoverCode]=useState('')
  const [recoverError,setRecoverError]=useState('')
  const [copyStatus,setCopyStatus]=useState('')
  const [copyFallback,setCopyFallback]=useState('')
  // Keep the independent backup flow out of legacy rooms; migration must
  // establish the account scope before any data can be sent there.
  const autoSync = Boolean(formalAccount && buddyService?.autoSync === true && buddyService?.account && !showLegacySync)
  const accountName = autoSync ? buddyService?.account?.accountName : ''
  const showPrivateBackup = Boolean((autoSync || buddyService?.backupV3Available) && !showLegacySync)
  const privateBackupLabel = autoSync ? (buddyService.autoSyncStatus || '等待同步') : buddyService?.backupV3Enabled ? '云备份已开启' : '仅本机'
  const [view, setView] = useState(simple&&['buddies','sync','recovery'].includes(initialSettingsView)?'backup':initialSettingsView || 'main')
  const [accountProfileFromBackup,setAccountProfileFromBackup]=useState(false)
  const [authOrigin, setAuthOrigin] = useState('backup')
  const [authPageEpoch,setAuthPageEpoch]=useState(0)
  const [authTitle, setAuthTitle] = useState('登录账号')
  const authBusyRef = useRef(false)
  const [authBusy,setAuthBusy] = useState(false)
  const markAuthBusy = busy => { authBusyRef.current=busy; setAuthBusy(busy) }
  const [inviteOnReturn,setInviteOnReturn] = useState(initialSettingsView==='buddies')
  const canLogin = Boolean(buddyService?.onSettingsAuthenticate || buddyService?.onLogin) && !buddyService?.account
  const openLogin = origin => {
    if (!canLogin || authBusyRef.current) return
    setAuthOrigin(origin);setAuthTitle('登录账号');setInviteOnReturn(false)
    enter('auth')
  }
  const [stopSyncScope, setStopSyncScope] = useState(null)
  const [restorePointerFocus, setRestorePointerFocus] = useState(false)
  useEffect(() => {
    if (open === false || view !== 'backup') { setRestorePointerFocus(false); return }
    const keyboard = event => { if (event.key === 'Tab' || event.key === 'Enter' || event.key === ' ') setRestorePointerFocus(false) }
    window.addEventListener('keydown', keyboard, true)
    return () => window.removeEventListener('keydown', keyboard, true)
  }, [open, view])
  useEffect(() => { if (open === false || view !== (simple?'backup':'sync')) setStopSyncScope(null) }, [open, view, simple])
  // 初次打开抽屉保持静止，只有真正切进子页或从子页返回时才播方向动画（避免停稳瞬间再闪第二下）。
  const [nav, setNav] = useState('')
  const [newName, setNewName] = useState('')
  const [renameTarget, setRenameTarget] = useState(null)
  const [nameDraft, setNameDraft] = useState('')
  const [confirmTarget, setConfirmTarget] = useState(null)
  const [profileError, setProfileError] = useState('')
  const logoutBusy = useRef(false)
  const [loggingOut,setLoggingOut]=useState(false)
  const logoutAccount=async()=>{if(logoutBusy.current)return;logoutBusy.current=true;setLoggingOut(true);setProfileError('');try{await buddyService?.onLogout?.()}catch(e){setProfileError(e?.message||'未能退出，请重试。')}finally{logoutBusy.current=false;setLoggingOut(false)}}
  const renameId = renameTarget?.id
  const confirmId = confirmTarget?.id
  const [menu, setMenu] = useState(null)
  const [preview, setPreview] = useState(null)
  const [importError, setImportError] = useState('')
  const [accountBackupError,setAccountBackupError]=useState('')
  const exportAccountFile=()=>{setAccountBackupError('');try{onAccountBackup?.()}catch(e){setAccountBackupError(e?.message||'未能导出备份，请重试。')}}
  useEffect(()=>{if(open===false||!['backup','main'].includes(view))setAccountBackupError('')},[open,view])
  // 弹层菜单回调与文件读取完成时间可能晚于 React 重绘，读取最新已呈现的上下文。
  const latest = useRef(null)
  latest.current = { document, device, cloud, open, view }
  const previewContext = useRef(null)
  const [selection] = useState(() => createBackupSelection(value => {
    previewContext.current = value ? { preview: value, expectedDocument: latest.current.document, expectedCloud: latest.current.cloud } : null
    setPreview(value)
  }, setImportError))
  useEffect(() => {
    if (open === false || view !== 'profiles') {
      setNewName(''); setRenameTarget(null); setNameDraft(''); setConfirmTarget(null); setProfileError('')
    }
  }, [open, view])
  useEffect(() => {
    if (renameId && !document.profiles.some(row => row.id === renameId)) {
      setRenameTarget(null); setNameDraft(''); setProfileError('该训练人已不存在，请重新选择。')
    }
    if (confirmId && !document.profiles.some(row => row.id === confirmId)) {
      setConfirmTarget(null); setProfileError('该训练人已不存在，请重新选择。')
    }
  }, [document.profiles, renameId, confirmId])
  useEffect(() => {
    if (open === false || view !== 'backup') selection.clear()
    return () => selection.invalidate()
  }, [open, view, selection])
  const subOpen = layers ? layers.isOpen('settings-sub') : false
  useEffect(() => {
    if (layers && view !== 'main' && !subOpen) { setNav('back'); setView('main') }
  }, [layers, subOpen, view])
  const enter = (next) => {
    if(next!=='buddies')setInviteOnReturn(false)
    setNav('forward'); setView(next)
    layers?.open?.('settings-sub')
  }
  const parentView = view==='recovery' ? 'buddies' : view==='auth' ? authOrigin : view==='profiles'&&accountProfileFromBackup ? 'backup' : stage2Settings && view === 'profiles' ? 'backup' : stage2Settings && view === 'about' ? 'feedback' : 'main'
  const resetAuthPage=()=>{setAuthTitle('登录账号');setAuthPageEpoch(n=>n+1)}
  useEffect(() => layers?.registerBackGuard?.('settings-sub', () => {
    if (authBusyRef.current) return false
    if(view==='auth'&&authTitle!=='登录账号'){resetAuthPage();return false}
    if (parentView === 'main') return true
    setInviteOnReturn(false); setNav('back'); setView(parentView); return false
  }), [layers?.registerBackGuard, parentView, view, authTitle])
  const back = () => {
    if(authBusyRef.current)return
    if(view==='auth'&&authTitle!=='登录账号'){resetAuthPage();return}
    setInviteOnReturn(false); setNav('back'); setView(parentView)
    if (parentView === 'main') layers?.close?.('settings-sub')
  }

  const closeSettings=()=>{if(authBusyRef.current)return;if(view==='auth'){setNav('back');setView(authOrigin)}else onClose()}

  const statusText =
    sync.status === 'ok'
      ? '已同步'
      : sync.status === 'error'
        ? syncErrorText(sync.message)
        : sync.status === 'syncing'
          ? '正在同步…'
          : cloud.roomKey
            ? '自动同步已开启'
            : '本机模式，仅保存在本机'
  const syncModeTitle = buddyService?.protectedPair ? '双人训练同步' : legacyUnknown ? '共享同步' : legacyConfigured ? '共享同步' : '仅本机'
  const simpleSyncLabel = legacyUnknown?'待核对':sync.status==='ok'?'已同步':sync.status==='error'?'同步失败':sync.status==='syncing'?'同步中':cloud.roomKey?'待同步':'仅本机'
  const syncLabel = buddyService?.protectedPair ? (sync.status==='ok'?'已同步':'双人空间') : legacyUnknown ? '待核对' : syncSummary(sync.status, cloud.roomKey)
  useEffect(() => {
    if (!open || view!=='recovery') { setRecoverCode('');setRecoverError('') }
    if (!open || view!=='sync') { setCopyStatus('');setCopyFallback('') }
  },[open,view])
  const copyLegacyRecovery=async()=>{
    const code=getLegacyRecoveryCode()
    if(!code){setCopyStatus('原同步身份已变化，请重新打开。');return}
    try{await navigator.clipboard.writeText(code);setCopyStatus('已复制。请只在原来的另一台手机使用。')}
    catch{
      const field=globalThis.document.createElement('textarea')
      field.value=code;field.style.cssText='position:fixed;left:-9999px;top:0;opacity:0'
      globalThis.document.body.appendChild(field)
      try{field.select();if(!globalThis.document.execCommand('copy'))throw Error();setCopyStatus('已复制。请只在原来的另一台手机使用。')}
      catch{setCopyFallback(code);setCopyStatus('请长按复制恢复码。')}
      finally{field.remove()}
    }
  }
  const restoreLegacy=async()=>{
    if(authBusyRef.current||!canRecoverLegacy)return
    markAuthBusy(true);setRecoverError('')
    try {
      await reconnectLegacy(recoverCode)
      setRecoverCode('')
      buddyService?.onLegacyScopeChanged?.()
      enter('sync')
    }catch(e){setRecoverError(e?.message||'暂未恢复，原记录保留。')}
    finally{markAuthBusy(false)}
  }
  const stopLegacySync = () => {
    if (!stopSyncScope || cloudScopeChanged(stopSyncScope, cloud) || buddyService?.protectedPair) { setStopSyncScope(null); return }
    setStopSyncScope(null)
    if (disconnectCloud()) buddyService?.onLegacyScopeChanged?.()
  }
  // 状态摘要按状态着色：失败一眼可见，同步中是品牌色，已同步是成功绿。
  const syncTone = sync.status === 'error' ? 'is-error' : sync.status === 'syncing' ? 'is-syncing' : sync.status === 'ok' ? 'is-ok' : ''

  const add = () => {
    if(preservePairRoster)return
    const invalid=nicknameError(newName);if(invalid){setProfileError(invalid);return}
    const { document: next, profile: created } = addProfile(document, newName)
    setProfileError('')
    if (commit(next, { expectedDocument: document, onError: setProfileError })) {
      touch('profile', created.id)
      setNewName('')
    }
  }

  const renaming=useRef(false)
  const rename = async (entry) => {
    if(renaming.current)return
    setProfileError('')
    if (renameTarget?.id !== entry.id || renameTarget.baseline !== JSON.stringify(entry)) {
      setRenameTarget(null); setNameDraft('')
      setProfileError('训练人档案已在其他设备更新，请重新选择并修改名称。')
      return
    }
    const name = nameDraft.trim()
    const invalid=nicknameError(nameDraft);if(invalid){setProfileError(invalid);return}
    if (name === entry.name) { setRenameTarget(null); setNameDraft(''); return }
    let source=document,target=entry
    if(formalAccount){
      if(!buddyService?.onRenameAccount){setProfileError('账号昵称需联网核验。');return}
      renaming.current=true
      try{
        await buddyService.onRenameAccount(name)
        source=latest.current.document
        target=source.profiles.find(row=>row.id===entry.id)
        if(!target||target.name!==entry.name){setProfileError('账号昵称已修改，本机档案刚刚变化，请重新打开确认。');return}
      }catch(error){setProfileError(error.message);return}
      finally{renaming.current=false}
    }
    if (commit(withProfile(source, { ...target, name }), { expectedDocument: source, onError: setProfileError })) {
      touch('profile', entry.id)
      setRenameTarget(null); setNameDraft('')
    }
  }

  const remove = (entry) => {
    if(preservePairRoster || buddyService?.protectedPair)return
    setProfileError('')
    if (!document.profiles.some(row => row.id !== entry.id)) {
      setConfirmTarget(null)
      setProfileError('至少保留一位训练人，不能删除最后一个档案。')
      return
    }
    if (confirmTarget?.id !== entry.id || confirmTarget.signature !== profileDeleteSignature(document, entry.id)) {
      setConfirmTarget(null)
      setProfileError('这个训练人或训练记录已更新，请重新核对后再确认删除。')
      return
    }
    if (commit(withoutProfile(document, entry.id), { expectedDocument: document, onError: setProfileError })) {
      setConfirmTarget(null)
      if (device.defaultProfileId === entry.id) updateDevice({ defaultProfileId: '' })
    }
  }

  // 低频操作收进「更多」：一行只留「切换」和 ⋯，和周计划的方案管理一个做法。菜单也走弹层栈，返回键先关它。
  const openMenu = (entry, isDefault) => {
    const options = [
      { value: 'rename', label: '重命名' },
      { value: 'default', label: isDefault ? '取消默认进入' : '设为默认进入' },
    ]
    if (!preservePairRoster && !buddyService?.protectedPair && document.profiles.some(row => row.id !== entry.id)) options.push({ value: 'delete', label: '删除', sub: '删除后无法恢复' })
    setMenu({
      title: entry.name,
      options,
      onPick: (action) => {
        const live = latest.current
        if (live.open === false || live.view !== 'profiles') return
        const target = live.document.profiles.find(row => row.id === entry.id)
        setRenameTarget(null); setNameDraft(''); setConfirmTarget(null); setProfileError('')
        if (!target || JSON.stringify(target) !== JSON.stringify(entry)) {
          setProfileError('训练人档案已更新，请重新打开操作菜单。')
          return
        }
        if (action === 'rename') {
          setRenameTarget({ id: target.id, baseline: JSON.stringify(target) })
          setNameDraft(target.name)
        } else if (action === 'default') {
          if ((live.device.defaultProfileId === target.id) !== isDefault) {
            setProfileError('默认训练人设置已更新，请重新打开操作菜单。')
            return
          }
          updateDevice({ defaultProfileId: isDefault ? '' : target.id })
        } else if (action === 'delete') {
          if(preservePairRoster||buddyService?.protectedPair)return
          if (!live.document.profiles.some(row => row.id !== target.id)) {
            setProfileError('至少保留一位训练人，不能删除最后一个档案。')
            return
          }
          setConfirmTarget({ id: target.id, name: target.name, signature: profileDeleteSignature(live.document, target.id), counts: countProfileRecords(live.document, target.id) })
        }
      },
    })
    layers?.open?.('settings-menu')
  }
  const closeMenu = () => {
    // 配置留到退场动画播完再清：现在就 setMenu(null) 的话弹层会被立刻卸载，动画没机会播。
    if (layers) layers.close?.('settings-menu')
    else setMenu(null)
  }
  const menuOpen = Boolean(menu) && (layers ? layers.isOpen('settings-menu') : true)
  const menuShown = Boolean(menu) && (layers ? (layers.isMounted ? layers.isMounted('settings-menu') : layers.isOpen('settings-menu')) : true)
  useEffect(() => {
    if (menu && !menuShown) setMenu(null)
  }, [menu, menuShown])

  const onFile = event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) void selection.read(file)
  }

  const confirmImport = () => {
    const target = previewContext.current
    if (open === false || view !== 'backup' || !selection.isCurrent(preview) || target?.preview !== preview) return
    if (document !== target.expectedDocument || cloudScopeChanged(target.expectedCloud, cloud)) {
      selection.clear()
      setImportError('本机记录或同步设置已更新，请重新选择备份文件并核对后再恢复。')
      return
    }
    if (importText(preview.text, { expectedDocument: target.expectedDocument, expectedCloud: target.expectedCloud })) {
      selection.clear()
      buddyService?.onLegacyScopeChanged?.()
      onClose()
    } else {
      selection.clear()
      setImportError('恢复未完成，请检查本机提示后重新选择备份文件。')
    }
  }

  const row = (title, side, next, sideClass = '') => (
    <li>
      <button type="button" className="list-row" onClick={() => enter(next)}>
        <span className="list-main"><span className="list-title">{title}</span></span>
        {side && <span className={['list-side', sideClass].filter(Boolean).join(' ')}>{side}</span>}
        <Icon name="chevron" size={16} className="list-arrow" />
      </button>
    </li>
  )

  return (
    <>
      <Drawer open={open} onClose={onClose} beforeDismiss={()=>{if(authBusyRef.current)return false;if(view==='auth'){closeSettings();return false}return true}} label="设置">
        <header className="sheet-head settings-head" data-sub={view !== 'main'} data-nav={nav || undefined}>
          {view !== 'main' && <button type="button" className="icon-btn is-back" disabled={authBusy} onClick={back} aria-label="返回"><Icon name="back" size={20} /></button>}
          <h2 className={view === 'main' ? 't-title' : 't-head'}><span key={view} className="settings-title">{view === 'main' ? '设置' : view==='auth'?authTitle:stage2Settings&&view==='feedback'?'帮助与反馈':view==='profiles'&&(autoSync||stage2Settings||accountProfileFromBackup)?'我的账号':VIEWS[view]}</span></h2>
          <button type="button" className="icon-btn" disabled={authBusy} onClick={closeSettings} aria-label="关闭"><Icon name="close" size={20} /></button>
        </header>
        {/* key={view}：只在真正切换子页时播方向转场；刚打开抽屉停在主页时不挂动画类，避免停稳后二次淡入闪屏。 */}
        <div key={view} data-settings-view={view} data-simple-sharing={simple?"true":undefined} className={['drawer-body stack', nav === 'forward' ? 'is-forward' : nav === 'back' ? 'is-back' : ''].filter(Boolean).join(' ')}>
          {view === 'main' && stage2Settings && (
            <ul className="list-group" aria-label="设置选项">
              {row('账号与备份', buddyService?.account ? (accountName || buddyService.account.accountName || '已登录') : '仅本机', 'backup')}
              {row('训练搭子', buddyService?.offlineOwner ? '联网后使用' : buddyStatus, 'buddies')}
              <li><div className="list-row list-row--passive" data-theme-row><span className="list-main"><span className="list-title">外观</span></span><ChipGroup label="外观" variant="compact" value={device.theme} onPick={(value) => updateDevice({ theme: value })} items={THEMES.map(([value, label]) => ({ value, label }))}/></div></li>
              {row('帮助与反馈', '', 'feedback')}
            </ul>
          )}
          {view === 'main' && !stage2Settings && (
            <>
              <button type="button" className="profile-card" onClick={() => {setAccountProfileFromBackup(false);enter('profiles')}}>
                <span className="avatar" aria-hidden="true">{profile.name.slice(0, 1)}</span>
                <span className="list-main">
                  <span className="list-title">{profile.name}</span>
                  {accountName && <span className="t-sub account-name">账号：{accountName}</span>}
                  <span className="t-sub">{`当前训练人${document.profiles.length > 1 ? ` · 共 ${document.profiles.length} 人` : ''}`}</span>
                </span>
                <Icon name="chevron" size={16} />
              </button>
              <section className="group">
                <h3 className="t-sub group-title">通用</h3>
                <ul className="list-group">
                  {buddyService?.guestArchive&&<li><p className="t-sub">当前为以前的本机独立副本。账号内的新训练记录仍保存在该账号，登录后查看。</p></li>}
                  {buddyService?.offlineOwner&&<li><div className="list-row list-row--passive"><span className="list-main"><span className="list-title">离线记录</span><span className="t-sub">本机训练照常保存；远程功能暂未核验</span></span>{buddyService.online&&<button type="button" className="text-btn" onClick={buddyService.onReconnect}>重新连接</button>}</div></li>}
                  {!simple && showLegacySync && row('数据与同步', syncLabel, 'sync', syncTone)}
                  {!simple && buddyService?.enabled && row('训练搭子', buddyStatus, 'buddies')}
                  {!simple && formalAccount && !autoSync && <li><div className="list-row list-row--passive"><span className="list-main"><span className="list-title">个人训练档案</span><span className="t-sub">{showPrivateBackup && buddyService?.backupV3Enabled ? '搭子记录单独接收，云备份状态见账号与备份' : '搭子记录单独接收，本机训练数据留在此设备'}</span></span></div></li>}
                  {/* 外观整行仅排版；只有内部浮片是交互控件，按压或滑动不高亮父行。 */}
                  <li>
                    <div className="list-row list-row--passive" data-theme-row>
                      <span className="list-main"><span className="list-title">外观</span></span>
                      <ChipGroup label="外观" variant="compact" value={device.theme} onPick={(value) => updateDevice({ theme: value })}
                        items={THEMES.map(([value, label]) => ({ value, label }))} />
                    </div>
                  </li>
                  {(simple||!formalAccount || showPrivateBackup) && row('账号与备份', simple&&deviceRecoveryCode?'设备码 '+deviceRecoveryCode:simple&&showLegacySync?simpleSyncLabel:showLegacySync ? '' : privateBackupLabel, 'backup')}
                  {!simple && formalAccount && !showPrivateBackup && onAccountBackup && <li><button type="button" className="list-row" onClick={exportAccountFile}><span className="list-main"><span className="list-title">导出备份文件</span></span><Icon name="chevron" size={16}/></button></li>}
                </ul>
              </section>
              {accountBackupError&&<p className="error" role="alert">{accountBackupError}</p>}
              <section className="group">
                <h3 className="t-sub group-title">其他</h3>
                <ul className="list-group">{row('反馈建议', '', 'feedback')}{row('关于 Easy Pro', `v${version}`, 'about')}</ul>
              </section>
            </>
          )}

          {view === 'profiles' && (
            <section className="group">
              {profileError && <p className="error" role="alert">{profileError}</p>}
              <ul className="list-group">
                {document.profiles.map((entry) => {
                  const counts = countProfileRecords(document, entry.id)
                  const isDefault = device.defaultProfileId === entry.id
                  return (
                    <li key={entry.id}>
                      <div className="list-row list-row--passive">
                        <div className="list-main">
                          {renameId === entry.id ? (
                            <input className="input" value={nameDraft} aria-label={`${entry.name} 的新名字`} onChange={(event) => setNameDraft(event.target.value)} />
                          ) : (
                            <span className="list-title">
                              {entry.name}
                              {!autoSync&&entry.id === profile.id && <span className="tag">当前</span>}
                              {!autoSync&&isDefault && <span className="tag">默认进入</span>}
                            </span>
                          )}
                          <span className="t-sub">{autoSync?`账号：${accountName}`:`${counts.sets} 组`}</span>
                        </div>
                        <div className="list-actions">
                          {renameId === entry.id ? (
                            <>
                              <button type="button" className="text-btn" onClick={() => rename(entry)}>保存</button>
                              <button type="button" className="text-btn" onClick={() => { setRenameTarget(null); setNameDraft('') }}>取消</button>
                            </>
                          ) : confirmId === entry.id ? (
                            <>
                              <button type="button" className="text-btn is-danger is-confirm" onClick={() => remove(entry)}>确认删除</button>
                              <button type="button" className="text-btn" onClick={() => setConfirmTarget(null)}>取消</button>
                            </>
                          ) : (
                            <>
                              {entry.id !== profile.id && <button type="button" className="text-btn" onClick={() => switchProfile(entry.id)}>切换</button>}
                              {formalAccount&&buddyService?.onRenameAccount&&<button type="button" className="text-btn" onClick={()=>{setRenameTarget({id:entry.id,baseline:JSON.stringify(entry)});setNameDraft(entry.name)}}>改名</button>}
                              {!formalAccount && <button type="button" className="icon-btn is-quiet" onClick={() => openMenu(entry, isDefault)} aria-label={`${entry.name} 更多操作`}><Icon name="more" size={18} /></button>}
                            </>
                          )}
                        </div>
                      </div>
                      {confirmId === entry.id && (
                        <p className="hint list-hint">删除「{confirmTarget.name}」将清除 {confirmTarget.counts.sets} 组、{confirmTarget.counts.sports} 条其他运动、{confirmTarget.counts.bodyStats} 条身体数据和 {confirmTarget.counts.plans} 套周计划，删除后无法恢复。</p>
                      )}
                    </li>
                  )
                })}
              </ul>
              {autoSync&&buddyService?.onLogout&&<button type="button" className="btn btn-ghost block" disabled={loggingOut} onClick={logoutAccount}>{loggingOut?'正在退出…':'退出登录'}</button>}
              {!formalAccount && !buddyService?.protectedPair && !preservePairRoster && (document.profiles.length>1||profile.gymMode!=='generic') && <div className="row">
                <input className="input" value={newName} placeholder="训练人姓名" aria-label="训练人姓名" onChange={(event) => setNewName(event.target.value)} />
                <button type="button" className="btn btn-ghost" disabled={!newName.trim()} onClick={add}>添加训练人</button>
              </div>}
            </section>
          )}

          {!simple && view === 'buddies' && buddyService?.enabled && (
            <>
            <TrainingBuddies service={{ ...buddyService, onResolveLegacy: undefined, onOpenLegacySync: showLegacySync ? () => enter('sync') : undefined }}
              showHeading={false} onOpenLogin={()=>openLogin('buddies')} initialInvite={inviteOnReturn} legacyCompatibility={legacyCollaboration} legacyProfiles={document.profiles.filter(entry=>entry.id!==profile.id)} />
            {canRecoverLegacy&&<section className="group"><ul className="list-group">{row('恢复原同步','','recovery')}</ul></section>}
            </>
          )}

          {!simple && view==='recovery'&&canRecoverLegacy&&<section className="group stack">
            <p className="t-sub">在仍能同步的原手机，打开设置 → 数据与同步 → 复制恢复码。只恢复相同的两人档案，保留本机记录。</p>
            <label className="field"><span>恢复码</span><input className="input" aria-label="恢复码" type="password" autoComplete="off" autoCapitalize="off" spellCheck={false} value={recoverCode} onChange={e=>{setRecoverCode(e.target.value);setRecoverError('')}} placeholder="粘贴恢复码" /></label>
            <button type="button" className="btn btn-primary" disabled={!recoverCode.trim()||authBusy} onClick={restoreLegacy}>{authBusy?'核对中…':'确认恢复同步'}</button>
            {recoverError&&<p className="error" role="alert">{recoverError}</p>}
          </section>}

          {stage2Settings && view === 'buddies' && !buddyService?.enabled && <section className="group"><ul className="list-group"><li><div className="list-row list-row--passive"><span className="list-main"><span className="list-title">联网后使用</span></span>{buddyService?.online&&buddyService?.onReconnect&&<button type="button" className="text-btn" onClick={buddyService.onReconnect}>重新连接</button>}</div></li></ul></section>}
          {!simple && view === 'sync' && !formalAccount && (
            <div className="stack sync-settings">
              <section className="group">
                <ul className="list-group">
                  <li>
                    <div className="list-row list-row--passive">
                      <span className="list-main"><span className="list-title">{syncModeTitle}</span></span>
                      <span className={`list-side sync-line sync-${sync.status} sync-settings-state ${syncTone}`} role="status">
                        <span className="sync-dot" aria-hidden="true" />{legacyUnknown ? '待核对' : sync.status==='ok'?'已同步':sync.status==='syncing'?'同步中':sync.status==='error'?'同步失败':legacyConfigured?'待同步':'仅本机'}
                      </span>
                    </div>
                  </li>
                  {legacyConfigured && !legacyUnknown && <li>
                    <button type="button" className="list-row" disabled={sync.status === 'syncing'} onClick={syncNow}>
                      <span className="list-main"><span className="list-title">{sync.status === 'error' ? '重新同步' : sync.status === 'syncing' ? '正在同步…' : '立即同步'}</span></span>
                      <Icon name="sync" size={18} />
                    </button>
                  </li>}
                  {canCopyLegacy&&<li><button type="button" className="list-row" onClick={copyLegacyRecovery}><span className="list-main"><span className="list-title">复制恢复码</span></span><Icon name="chevron" size={16}/></button></li>}
                  {(legacyUnknown || legacyConfigured && sync.status === 'error') && <li>
                    <ExportRow layers={layers} data={document} label="导出备份" />
                  </li>}
                  {(legacyConfigured || legacyUnknown) && !buddyService?.protectedPair && <li>
                    <button type="button" className="list-row" onClick={()=>setStopSyncScope({...cloud})}>
                      <span className="list-main"><span className="list-title">关闭同步</span></span><Icon name="chevron" size={16}/>
                    </button>
                  </li>}
                </ul>
                {canCopyLegacy&&<p className="t-sub">恢复码是原共享钥匙，只给原来已授权的另一台手机，不要公开或发送给第三方。</p>}
                {copyStatus&&<p className="t-sub" role="status">{copyStatus}</p>}
                {copyFallback&&canCopyLegacy&&<input className="input" aria-label="恢复码（仅原两台手机使用）" readOnly value={copyFallback} onFocus={e=>e.target.select()}/>}
                {sync.status==='error'&&!legacyUnknown&&<p className="error" role="alert">{statusText}</p>}
                {!buddyService?.protectedPair&&<p className="t-sub">共享空间：知道共享信息的人可查看或修改训练和身体数据。</p>}
                {legacyUnknown&&<p className="error" role="status">原同步待核对，训练记录保留。</p>}
              </section>
              {stopSyncScope && !buddyService?.protectedPair && <div className="card stack settings-action-confirm" role="group" aria-label="确认关闭同步">
                <h3 className="t-head">关闭共享同步？</h3>
                <p className="t-body">{canCopyLegacy?'保留本机记录；之后如有原手机的恢复码，可核对后重新连接。':'保留本机记录，但关闭后不能从设置重新连接原共享空间。'}</p>
                <div className="row"><button type="button" className="btn btn-ghost" onClick={()=>setStopSyncScope(null)}>取消</button><button type="button" className="btn btn-danger is-confirm" onClick={stopLegacySync}>确认关闭</button></div>
              </div>}
            </div>
          )}

          {view === 'backup' && (simple || stage2Settings || !formalAccount || showPrivateBackup) && (
            <section className="group stack">
              {simple&& (legacyCollaboration||showLegacySync) && <ul className="list-group">
                <li><div className="list-row list-row--passive"><span className="list-main"><span className="list-title">{legacyCollaboration?'双人同步':'自动同步'}</span></span><span className="list-side sync-settings-state" role="status">{simpleSyncLabel}</span></div></li>
                {showLegacySync&&!buddyService?.protectedPair&&<li><button type="button" className="list-row" onClick={()=>setStopSyncScope({...cloud})}>关闭同步</button></li>}
              </ul>}
              {simple&&deviceRecoveryCode&&<p className="t-sub" role="status">设备确认码：<strong>{deviceRecoveryCode}</strong>（不是密码）</p>}
              {simple&&legacyCollaboration&&!deviceRecoveryCode&&buddyService?.onEnrollPair&&<ProtectedPairEnrollment enabled onEnroll={buddyService.onEnrollPair} keyless={buddyService.keylessPair} simplified/>}
              {simple&&stopSyncScope&&!buddyService?.protectedPair&&<div className="card stack settings-action-confirm" role="group" aria-label="确认关闭同步"><h3 className="t-head">关闭共享同步？</h3><p className="t-body">保留本机记录，不再拉取或上传原共享空间。</p><div className="row"><button type="button" className="btn btn-ghost" onClick={()=>setStopSyncScope(null)}>取消</button><button type="button" className="btn btn-danger is-confirm" onClick={stopLegacySync}>确认关闭</button></div></div>}
              {!formalAccount && !showLegacySync && !showPrivateBackup && !legacyCollaboration && <p className="t-sub">记录只保存在本机。换手机前请导出备份文件。</p>}
              {(formalAccount&&buddyService?.account || canLogin&&!showLegacySync&&!buddyService?.blocked || stage2Settings&&(buddyService?.guestArchive||buddyService?.offlineOwner) || showPrivateBackup&&buddyService?.account) && <ul className="list-group">
                {formalAccount&&buddyService?.account&&<li><button type="button" className="list-row" onClick={()=>{setAccountProfileFromBackup(true);enter('profiles')}}><span className="list-main"><span className="list-title">我的账号</span></span><span className="list-side">{accountName||buddyService.account.accountName||buddyService.account.displayName}</span><Icon name="chevron" size={16}/></button></li>}
                {!formalAccount&&canLogin&&!showLegacySync&&!buddyService?.blocked&&<li>{simple&&legacyCollaboration&&buddyService?.onEnrollPair?<details className="card stack"><summary className="t-sub">个人账号（独立档案）</summary><button type="button" className="list-row" onClick={()=>openLogin('backup')}><span className="list-main"><span className="list-title">登录账号</span><span className="t-sub">现有双人记录不会自动转入</span></span><Icon name="chevron" size={16}/></button></details>:<button type="button" className="list-row" onClick={()=>openLogin('backup')}><span className="list-main"><span className="list-title">登录账号</span><span className="t-sub">{buddyService.localArchiveOnly?'本机旧记录不会自动转入':'可开启云备份'}</span></span><Icon name="chevron" size={16}/></button>}</li>}
                {stage2Settings && buddyService?.guestArchive && <li><div className="list-row list-row--passive"><span className="list-main"><span className="list-title">本机记录</span><span className="t-sub">账号内的记录仍保留，登录后查看。</span></span></div></li>}
                {stage2Settings && buddyService?.offlineOwner && <li><div className="list-row list-row--passive"><span className="list-main"><span className="list-title">离线记录</span></span>{buddyService.online&&<button type="button" className="text-btn" onClick={buddyService.onReconnect}>重新连接</button>}</div></li>}
                {showPrivateBackup && buddyService?.account && <PrivateBackupPanel service={buddyService} />}
              </ul>}
              <ul className="list-group">
                {formalAccount ? <>
                  {onAccountBackup&&<li><button type="button" className="list-row" onClick={exportAccountFile}><span className="list-main"><span className="list-title">导出备份文件</span></span><Icon name="chevron" size={16}/></button></li>}
                  {buddyService?.onPreviewAccountRestore&&<AccountBackupRestore service={buddyService} pointerFocus={restorePointerFocus} onPointerDown={()=>setRestorePointerFocus(true)}/>}
                  {buddyService?.offlineOwner&&buddyService?.account?.accountName&&<li><div className="list-row list-row--passive"><span className="list-main"><span className="list-title">从文件恢复</span></span><span className="list-side">联网后可用</span></div></li>}
                </> : <>
                <li>
                  <ExportRow layers={layers} data={document} label="导出备份文件" />
                </li>
                <li>
                  <label className="list-row file-btn" data-pointer-focus={restorePointerFocus ? "true" : undefined} onPointerDown={() => setRestorePointerFocus(true)}>
                    <span className="list-main"><span className="list-title">从文件恢复</span></span>
                    <span className="list-side"><Icon name="chevron" size={16} /></span>
                    <input type="file" accept="application/json,.json" onChange={onFile} />
                  </label>
                </li>
                </>}
              </ul>
              {simple&&buddyService?.account&&!buddyService?.protectedPair&&<TrainingBuddies service={buddyService} maintenanceOnly/>}
              {simple&&formalAccount&&!autoSync&&buddyService?.onLogout&&<button type="button" className="btn btn-ghost block" disabled={loggingOut} onClick={logoutAccount}>{loggingOut?'正在退出…':'退出登录'}</button>}
              {accountBackupError&&<p className="error" role="alert">{accountBackupError}</p>}
              {!formalAccount && <>
              {orphanRecoveryMessage(document) && <p className="hint" role="status">{orphanRecoveryMessage(document)}</p>}
              <RecoveryHistoryButton />
              {importError && <p className="error">{importError}</p>}
              {preview && (
                <div className="preview backup-preview">
                  <p className="t-head">恢复前请确认</p>
                  <strong>当前本机</strong><RecordSummary data={document}/>
                  <strong>恢复后</strong><RecordSummary data={parseBackup(preview.text)}/>
                  <p className="t-sub">文件：{preview.name}</p>
                  <p className="t-sub">
                    {preview.summary.profiles.length} 位训练人（{preview.summary.profiles.map((entry) => `${entry.name} ${entry.sets} 组`).join('、') || '无'}）、
                    共 {preview.summary.sets} 组、{preview.summary.movements} 个自定义动作。
                  </p>
                  <p className="t-sub">恢复会替换本机全部数据并关闭云同步，不会将备份自动上传。可以先导出当前备份文件。</p>
                  <div className="row wrap">
                    <ExportRow layers={layers} data={document} label="先导出当前备份" standalone/>
                    <button type="button" className="btn btn-danger is-confirm" onClick={confirmImport}>确认替换本机数据</button>
                    <button type="button" className="btn btn-ghost" onClick={selection.clear}>取消</button>
                  </div>
                </div>
              )}
              </>}
            </section>
          )}

          {view === 'auth' && canLogin && <FreshOnboarding key={authPageEpoch} settingsAuth initialLogin usernameMode={Boolean(buddyService.usernameEnabled)}
            defaultAccountName={buddyService.settingsAccountName} onAuthTitle={setAuthTitle} onAuthBusy={markAuthBusy}
            onLogin={(name,password)=>buddyService.onSettingsAuthenticate?buddyService.onSettingsAuthenticate(authOrigin,'login',name,password):buddyService.onLogin(name,password)}
            onRegister={buddyService.onRegister?(name,password)=>buddyService.onSettingsAuthenticate?buddyService.onSettingsAuthenticate(authOrigin,'register',name,password):buddyService.onRegister(name,password):undefined}
            onResetPassword={buddyService.onResetPassword} localArchiveOnly={Boolean(buddyService.localArchiveOnly)}/>}

          {view === 'feedback' && (<>
            <ExperiencePanel sendFeedback={sendFeedback} readUsageSharing={readUsageSharing} setUsageSharing={setUsageSharing} markUsageNoticeShown={markUsageNoticeShown} noticeActive={open} />
            {stage2Settings && <ul className="list-group">{row('关于 Easy Pro', `v${version}`, 'about')}</ul>}
          </>)}

          {view === 'about' && (
            <section className="group">
              <div className="card about">
                <img className="about-icon" src="./icons/app-icon.png" alt="" />
                <strong className="t-head">Easy Pro</strong>
                <p className="t-sub">{`v${version}`}</p>
              </div>
              <UpdateCard canApply={() => sync.status !== 'syncing' && !window.document.querySelector('[data-editing="true"]')} />
            </section>
          )}
        </div>
      </Drawer>
      {/* 菜单自己会挂到 body，不受抽屉的 fixed 影响；返回键先关菜单（它在弹层栈顶）。 */}
      {menuShown && <PickerSheet {...menu} open={menuOpen} onClose={closeMenu} />}
    </>
  )
}
