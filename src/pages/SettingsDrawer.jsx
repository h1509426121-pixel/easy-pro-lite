import { useEffect, useRef, useState } from 'react'

import { version } from '../../package.json'
import Icon from '../components/Icon.jsx'
import ChipGroup from '../components/ChipGroup.jsx'
import PickerSheet from '../components/PickerSheet.jsx'
import UpdateCard from '../components/UpdateCard.jsx'
import TrainingBuddies, { buddyRows } from '../components/TrainingBuddies.jsx'
import { RecoveryHistoryButton } from '../components/RecoveryExport.jsx'
import { Drawer } from '../components/Sheet.jsx'
import { syncErrorText, syncSummary } from '../components/syncText.js'
import { localDate } from '../core/date.js'
import { orphanRecoveryMessage } from '../core/orphanRecovery.js'
import { safeCloudEndpoint, safePublicKey, validateCloudConfig } from '../core/cloudConfig.js'
import { countProfileRecords, exportBackup, withProfile, withoutProfile } from '../core/schema.js'
import { createBackupSelection } from '../core/backupSelection.js'
import { addProfile } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'

const THEMES = [
  ['system', '跟随系统'],
  ['light', '浅色'],
  ['dark', '深色'],
]
const VIEWS = { profiles: '训练人管理', buddies: '训练搭子', sync: '数据与同步', backup: '备份与恢复', about: '关于 Easy Pro Lite' }

const exportFile = (document) => {
  const url = URL.createObjectURL(new Blob([exportBackup(document)], { type: 'application/json' }))
  const link = window.document.createElement('a')
  link.href = url
  link.download = `easy-pro-backup-${localDate()}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// 不能只比较记录数量：同步可能在同一数量下更换或修改了某一组。仅比较真正会被删除的行，避免另一位训练人的普通变动干扰本次确认。
const profileDeleteSignature = (document, id) => JSON.stringify([
  document.profiles.filter(row => row.id === id),
  ...['sets', 'sports', 'bodyStats', 'plans'].map(key => document[key].filter(row => row.profileId === id)),
].map(rows => rows.map(row => JSON.stringify(row)).sort()))
const cloudScopeChanged = (before, current) => ['roomKey', 'endpoint', 'anonKey', 'offline'].some(key => before[key] !== current[key])

/** 设置抽屉：主列表只放单行入口与状态摘要，低频操作进二级子视图；系统返回键先退回主列表。 */
export default function SettingsDrawer({ open, onClose, layers, formalAccount, onAccountBackup, buddyService }) {
  const { document, device, profile, commit, updateDevice, switchProfile, importText, touch, cloud, isDefaultShared, sync, syncNow, connectCloud, enableDefaultCloud, disconnectCloud } = useStore()
  // Old local/shared use stays exactly the same; this status is descriptive,
  // not a remote grant or an account binding.
  const legacyCollaboration = Boolean(buddyService?.enabled && !buddyService.account && document.profiles.length > 1)
  const activeBuddies = Boolean(buddyService?.account && !buddyService.blocked && !buddyService.bindingRequired && buddyService.recordClient && buddyRows(buddyService.partners).length)
  const buddyStatus = legacyCollaboration ? '原有协作已开启' : activeBuddies ? '已开启' : '未开启'
  const [view, setView] = useState('main')
  // 初次打开抽屉保持静止，只有真正切进子页或从子页返回时才播方向动画（避免停稳瞬间再闪第二下）。
  const [nav, setNav] = useState('')
  const [newName, setNewName] = useState('')
  const [renameTarget, setRenameTarget] = useState(null)
  const [nameDraft, setNameDraft] = useState('')
  const [confirmTarget, setConfirmTarget] = useState(null)
  const [profileError, setProfileError] = useState('')
  const renameId = renameTarget?.id
  const confirmId = confirmTarget?.id
  const [menu, setMenu] = useState(null)
  const [preview, setPreview] = useState(null)
  const [importError, setImportError] = useState('')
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
  const safeCloudForm = () => ({ endpoint: safeCloudEndpoint(cloud.endpoint), anonKey: safePublicKey(cloud.anonKey), passphrase: '' })
  const [cloudForm, setCloudForm] = useState(safeCloudForm)
  const [cloudError, setCloudError] = useState('')
  const [pendingCloud, setPendingCloud] = useState(null)
  const [personalSetupOpen, setPersonalSetupOpen] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const confirmCloudRef = useRef(null)
  const patchCloud = (fields) => {
    setPendingCloud(null)
    setCloudError('')
    setCloudForm((current) => ({ ...current, ...fields }))
  }
  useEffect(() => { setPendingCloud(null) }, [open, view, cloud.roomKey, cloud.endpoint, cloud.anonKey, cloud.offline, document])
  useEffect(() => {
    if (open === false || view !== 'sync') {
      setCloudForm(safeCloudForm())
      setCloudError('')
      setPersonalSetupOpen(false)
      setAdvancedOpen(false)
    }
  }, [open, view, cloud])
  useEffect(() => {
    // A successful connection/disconnection replaces the form's target;
    // mere progress updates must not clear an in-progress personal setup.
    setCloudForm(safeCloudForm())
    setCloudError('')
    setPersonalSetupOpen(false)
    setAdvancedOpen(false)
  }, [cloud.endpoint, cloud.anonKey, cloud.roomKey])
  useEffect(() => {
    if (pendingCloud) confirmCloudRef.current?.scrollIntoView({ block: 'nearest' })
  }, [pendingCloud])
  const subOpen = layers ? layers.isOpen('settings-sub') : false
  useEffect(() => {
    if (layers && view !== 'main' && !subOpen) { setNav('back'); setView('main') }
  }, [layers, subOpen, view])
  const enter = (next) => {
    setNav('forward'); setView(next)
    layers?.open?.('settings-sub')
  }
  const back = () => {
    setNav('back'); setView('main')
    layers?.close?.('settings-sub')
  }

  const statusText =
    sync.status === 'ok'
      ? sync.message
      : sync.status === 'error'
        ? syncErrorText(sync.message)
        : sync.status === 'syncing'
          ? '正在同步…'
          : cloud.roomKey
            ? '自动同步已开启'
            : '本机模式，仅保存在本机'
  const syncModeTitle = isDefaultShared ? '旧共享空间' : cloud.roomKey ? '个人同步' : '仅本机'
  const syncLabel = isDefaultShared ? '旧共享空间' : syncSummary(sync.status, cloud.roomKey)
  // 状态摘要按状态着色：失败一眼可见，同步中是品牌色，已同步是成功绿。
  const syncTone = sync.status === 'error' ? 'is-error' : sync.status === 'syncing' ? 'is-syncing' : sync.status === 'ok' ? 'is-ok' : ''

  const add = () => {
    const { document: next, profile: created } = addProfile(document, newName)
    setProfileError('')
    if (commit(next, { expectedDocument: document, onError: setProfileError })) {
      touch('profile', created.id)
      setNewName('')
    }
  }

  const rename = (entry) => {
    setProfileError('')
    if (renameTarget?.id !== entry.id || renameTarget.baseline !== JSON.stringify(entry)) {
      setRenameTarget(null); setNameDraft('')
      setProfileError('训练人档案已在其他设备更新，请重新选择并修改名称。')
      return
    }
    const name = nameDraft.trim()
    if (!name) { setProfileError('请输入训练人姓名。'); return }
    if (name === entry.name) { setRenameTarget(null); setNameDraft(''); return }
    if (commit(withProfile(document, { ...entry, name }), { expectedDocument: document, onError: setProfileError })) {
      touch('profile', entry.id)
      setRenameTarget(null); setNameDraft('')
    }
  }

  const remove = (entry) => {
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
    if (document.profiles.some(row => row.id !== entry.id)) options.push({ value: 'delete', label: '删除', sub: '删除后无法恢复' })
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
      onClose()
    } else {
      selection.clear()
      setImportError('恢复未完成，请检查本机提示后重新选择备份文件。')
    }
  }

  const requestCustomCloud = () => {
    if (!cloudForm.passphrase.trim()) {
      setCloudError('请先填写个人同步口令')
      return
    }
    const form = { ...cloudForm, endpoint: cloudForm.endpoint.trim(), anonKey: cloudForm.anonKey.trim() }
    const error = validateCloudConfig(form)
    if (error) {
      setPendingCloud(null)
      setCloudError(error)
      // Reject before confirmation and clear unsafe pasted values. Do not
      // reflect an old secret or credential-bearing URL anywhere in the UI.
      setCloudForm({ ...form, endpoint: safeCloudEndpoint(form.endpoint), anonKey: safePublicKey(form.anonKey) })
      return
    }
    setCloudError('')
    setPendingCloud({ kind: 'custom', form, cloud, document })
  }
  const requestSharedCloud = () => {
    setCloudError('')
    setPendingCloud({ kind: 'default', cloud, document })
  }
  const confirmCloud = async () => {
    const target = pendingCloud
    setPendingCloud(null)
    if (!target) return
    if (cloudScopeChanged(target.cloud, cloud) || target.document !== document) {
      setCloudError('同步设置或本机数据刚刚更新，请重新确认')
      return
    }
    const consent = { confirmMigration: true, expectedDocument: target.document, expectedCloud: target.cloud }
    // Provider also checks its synchronously committed refs, even before the
    // next React render has caught up with a network update.
    const ok = target.kind === 'default' ? enableDefaultCloud(consent)
      : await connectCloud({ ...target.form, ...consent })
    if (ok) patchCloud({ passphrase: '' })
    else setCloudError('未能确认连接。请重新核对本机记录和同步设置后再确认。')
  }
  const togglePersonalSetup = () => {
    if (personalSetupOpen) patchCloud({ passphrase: '' })
    setPersonalSetupOpen(!personalSetupOpen)
  }
  const personalCloudForm = (
    <div className="stack sync-settings-form">
      <p className="t-sub">另一台设备输入同一个长口令即可同步。知道口令的人也能读写全部数据，并非独立账号。</p>
      <label className="field">
        <span>个人同步口令</span>
        <input className="input" type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} value={cloudForm.passphrase} placeholder="推荐使用独有的长口令" onChange={(event) => patchCloud({ passphrase: event.target.value })} />
      </label>
      <button type="button" className="btn btn-primary" onClick={requestCustomCloud}>用个人口令同步</button>
    </div>
  )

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
      <Drawer open={open} onClose={onClose} label="设置">
        <header className="sheet-head settings-head" data-sub={view !== 'main'} data-nav={nav || undefined}>
          {view !== 'main' && <button type="button" className="icon-btn is-back" onClick={back} aria-label="返回"><Icon name="back" size={20} /></button>}
          <h2 className={view === 'main' ? 't-title' : 't-head'}><span key={view} className="settings-title">{view === 'main' ? '设置' : VIEWS[view]}</span></h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={20} /></button>
        </header>
        {/* key={view}：只在真正切换子页时播方向转场；刚打开抽屉停在主页时不挂动画类，避免停稳后二次淡入闪屏。 */}
        <div key={view} className={['drawer-body stack', nav === 'forward' ? 'is-forward' : nav === 'back' ? 'is-back' : ''].filter(Boolean).join(' ')}>
          {view === 'main' && (
            <>
              <button type="button" className="profile-card" onClick={() => enter('profiles')}>
                <span className="avatar" aria-hidden="true">{profile.name.slice(0, 1)}</span>
                <span className="list-main">
                  <span className="list-title">{profile.name}</span>
                  <span className="t-sub">{`当前训练人${document.profiles.length > 1 ? ` · 共 ${document.profiles.length} 人` : ''}`}</span>
                </span>
                <Icon name="chevron" size={16} />
              </button>
              <section className="group">
                <h3 className="t-sub group-title">通用</h3>
                <ul className="list-group">
                  {!formalAccount && row('数据与同步', syncLabel, 'sync', syncTone)}
                  {buddyService?.enabled && row('训练搭子', buddyStatus, 'buddies')}
                  {formalAccount && <li><div className="list-row list-row--passive"><span className="list-main"><span className="list-title">个人训练档案</span><span className="t-sub">搭子记录单独接收，本机训练数据留在此设备</span></span></div></li>}
                  {/* 外观整行仅排版；只有内部浮片是交互控件，按压或滑动不高亮父行。 */}
                  <li>
                    <div className="list-row list-row--passive">
                      <span className="list-main"><span className="list-title">外观</span></span>
                      <ChipGroup label="外观" variant="compact" value={device.theme} onPick={(value) => updateDevice({ theme: value })}
                        items={THEMES.map(([value, label]) => ({ value, label }))} />
                    </div>
                  </li>
                  {!formalAccount && row('备份与恢复', '', 'backup')}
                  {formalAccount && onAccountBackup && <li><button type="button" className="list-row" onClick={onAccountBackup}><span className="list-main"><span className="list-title">导出个人训练备份</span></span><Icon name="chevron" size={16}/></button></li>}
                </ul>
              </section>
              <section className="group">
                <h3 className="t-sub group-title">其他</h3>
                <ul className="list-group">{row('关于 Easy Pro Lite', `v${version}`, 'about')}</ul>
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
                              {entry.id === profile.id && <span className="tag">当前</span>}
                              {isDefault && <span className="tag">默认进入</span>}
                            </span>
                          )}
                          <span className="t-sub">{counts.sets} 组</span>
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
              {!formalAccount && <div className="row">
                <input className="input" value={newName} placeholder="训练人姓名" aria-label="训练人姓名" onChange={(event) => setNewName(event.target.value)} />
                <button type="button" className="btn btn-ghost" disabled={!newName.trim()} onClick={add}>添加训练人</button>
              </div>}
            </section>
          )}

          {view === 'buddies' && buddyService?.enabled && (
            <TrainingBuddies service={{ ...buddyService, onResolveLegacy: buddyService.legacyUnknown ? () => { enter('sync'); return true } : buddyService.onResolveLegacy }}
              showHeading={false} legacyCompatibility={legacyCollaboration} />
          )}

          {view === 'sync' && !formalAccount && (
            <div className="stack sync-settings">
              <section className="group">
                <h3 className="t-sub group-title">当前状态</h3>
                <ul className="list-group">
                  <li>
                    <div className="list-row list-row--passive">
                      <span className="list-main">
                        <span className="list-title">{syncModeTitle}</span>
                        <span className={`sync-line sync-${sync.status} sync-settings-state`} role="status">
                          <span className="sync-dot" aria-hidden="true" />{statusText}
                        </span>
                      </span>
                    </div>
                  </li>
                  {cloud.roomKey && (
                    <li>
                      <button type="button" className="list-row" disabled={sync.status === 'syncing'} onClick={syncNow}>
                        <span className="list-main"><span className="list-title">{sync.status === 'error' ? '重新同步' : sync.status === 'syncing' ? '正在同步…' : '立即同步'}</span></span>
                        <span className="list-side"><Icon name="sync" size={18} /></span>
                      </button>
                    </li>
                  )}
                </ul>
                {isDefaultShared && (
                  <p className="t-sub sync-settings-note">当前使用旧共享空间，不是个人账号。其他使用者可能读取或修改你的全部训练和身体数据。</p>
                )}
              </section>

              <section className="group">
                <h3 className="t-sub group-title">同步方式</h3>
                <ul className="list-group">
                  {cloud.roomKey && (
                    <li>
                      <button type="button" className="list-row" aria-expanded={personalSetupOpen} onClick={togglePersonalSetup}>
                        <span className="list-main"><span className="list-title">切换个人同步</span></span>
                        <Icon name="chevron" size={16} className={personalSetupOpen ? 'sync-settings-arrow is-expanded' : 'sync-settings-arrow'} />
                      </button>
                    </li>
                  )}
                  {(!cloud.roomKey || personalSetupOpen) && <li>{personalCloudForm}</li>}
                  {cloud.roomKey && (
                    <li>
                      <button type="button" className="list-row" onClick={disconnectCloud}>
                        <span className="list-main"><span className="list-title">关闭同步</span></span>
                        <span className="list-side">保留本机数据</span>
                      </button>
                    </li>
                  )}
                </ul>
              </section>

              <details className="more list-group sync-settings-advanced" open={advancedOpen} onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}>
                <summary>高级设置<Icon name="chevron" size={16} /></summary>
                <div className="stack sync-settings-form">
                  <p className="t-sub">仅使用自建同步服务时需要修改以下设置。</p>
                  <label className="field">
                    <span>同步地址</span>
                    <input className="input" type="url" spellCheck={false} autoCapitalize="none" value={cloudForm.endpoint} placeholder="https://xxxx.supabase.co" onChange={(event) => patchCloud({ endpoint: event.target.value })} />
                  </label>
                  <label className="field">
                    <span>公开客户端密钥</span>
                    <input className="input" type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} value={cloudForm.anonKey} placeholder="匿名或 Publishable 密钥" onChange={(event) => patchCloud({ anonKey: event.target.value })} />
                  </label>
                  {!isDefaultShared && <button type="button" className="btn btn-ghost" onClick={requestSharedCloud}>加入原共享空间</button>}
                </div>
              </details>
              {cloudError && <p className="error" role="alert">{cloudError}</p>}
              {pendingCloud && <div ref={confirmCloudRef} className="card stack sync-settings-confirm" role="group" aria-label="确认同步范围">
                <h3 className="t-head">确认同步范围</h3>
                {pendingCloud.kind === 'default' ? (
                  <p className="t-sub">目标：旧共享空间，不是个人账号。其他使用者可能读取或修改你的全部档案及训练、身体数据。请仅在确实希望使用原共享空间时继续。</p>
                ) : (
                  <p className="t-sub">目标：个人口令空间（服务器 {new URL(pendingCloud.form.endpoint).host}）。知道同一口令的人也可以读取或修改数据。</p>
                )}
                <p className="t-sub">{cloud.roomKey ? '当前已连接同步空间。' : '当前仅保存在本机。'}确认后会将本机 {document.profiles.length} 位训练人的档案、训练、身体数据及删除记录与目标空间合并，不只是下载。请先导出备份；不希望共享请取消。</p>
                <button type="button" className="text-btn" onClick={() => exportFile(document)}>先导出当前备份</button>
                <button type="button" className="btn btn-danger is-confirm" onClick={confirmCloud}>确认合并并同步</button>
                <button type="button" className="btn btn-ghost" onClick={() => setPendingCloud(null)}>取消</button>
              </div>}
            </div>
          )}

          {view === 'backup' && !formalAccount && (
            <section className="group">
              <ul className="list-group">
                <li>
                  <button type="button" className="list-row" onClick={() => exportFile(document)}>
                    <span className="list-main"><span className="list-title">导出全量备份（JSON）</span></span>
                    <span className="list-side"><Icon name="chevron" size={16} /></span>
                  </button>
                </li>
                <li>
                  <label className="list-row file-btn">
                    <span className="list-main"><span className="list-title">导入备份文件…</span></span>
                    <span className="list-side"><Icon name="chevron" size={16} /></span>
                    <input type="file" accept="application/json,.json" onChange={onFile} />
                  </label>
                </li>
              </ul>
              {orphanRecoveryMessage(document) && <p className="hint" role="status">{orphanRecoveryMessage(document)}</p>}
              <RecoveryHistoryButton />
              {importError && <p className="error">{importError}</p>}
              {preview && (
                <div className="preview">
                  <p>
                    文件「{preview.name}」。将导入 {preview.summary.profiles.length} 位训练人（{preview.summary.profiles.map((entry) => `${entry.name} ${entry.sets} 组`).join('、') || '无'}）、
                    共 {preview.summary.sets} 组、{preview.summary.movements} 个自定义动作。导入会替换本机全部数据并关闭云同步，不会将备份自动上传。
                  </p>
                  <div className="row wrap">
                    <button type="button" className="btn btn-ghost" onClick={() => exportFile(document)}>先导出当前备份</button>
                    <button type="button" className="btn btn-danger is-confirm" onClick={confirmImport}>确认替换本机数据</button>
                    <button type="button" className="btn btn-ghost" onClick={selection.clear}>取消</button>
                  </div>
                </div>
              )}
            </section>
          )}

          {view === 'about' && (
            <section className="group">
              <div className="card about">
                <img className="about-icon" src="./icons/app-icon.png" alt="" />
                <strong className="t-head">Easy Pro Lite</strong>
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
