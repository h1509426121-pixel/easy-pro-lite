import { useEffect, useState } from 'react'

import { version } from '../../package.json'
import Icon from '../components/Icon.jsx'
import ChipGroup from '../components/ChipGroup.jsx'
import PickerSheet from '../components/PickerSheet.jsx'
import UpdateCard from '../components/UpdateCard.jsx'
import { Drawer } from '../components/Sheet.jsx'
import { syncErrorText } from '../components/syncText.js'
import { localDate } from '../core/date.js'
import { countProfileRecords, exportBackup, parseBackup, summarize, withProfile, withoutProfile } from '../core/schema.js'
import { addProfile } from '../state/session.js'
import { useStore } from '../state/StoreContext.jsx'

const THEMES = [
  ['system', '跟随系统'],
  ['light', '浅色'],
  ['dark', '深色'],
]
const VIEWS = { profiles: '训练人管理', sync: '数据与同步', backup: '备份与恢复', about: '关于 Easy Pro' }

const exportFile = (document) => {
  const url = URL.createObjectURL(new Blob([exportBackup(document)], { type: 'application/json' }))
  const link = window.document.createElement('a')
  link.href = url
  link.download = `easy-pro-backup-${localDate()}.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** 设置抽屉：主列表只放单行入口与状态摘要，低频操作进二级子视图；系统返回键先退回主列表。 */
export default function SettingsDrawer({ open, onClose, layers }) {
  const { document, device, profile, commit, updateDevice, switchProfile, importText, touch, cloud, sync, syncNow, connectCloud, enableDefaultCloud, disconnectCloud } = useStore()
  const [view, setView] = useState('main')
  // 初次打开抽屉保持静止，只有真正切进子页或从子页返回时才播方向动画（避免停稳瞬间再闪第二下）。
  const [nav, setNav] = useState('')
  const [newName, setNewName] = useState('')
  const [renameId, setRenameId] = useState('')
  const [nameDraft, setNameDraft] = useState('')
  const [confirmId, setConfirmId] = useState('')
  const [menu, setMenu] = useState(null)
  const [preview, setPreview] = useState(null)
  const [importError, setImportError] = useState('')
  const [cloudForm, setCloudForm] = useState({ endpoint: cloud.endpoint, anonKey: cloud.anonKey, passphrase: '' })
  const [cloudError, setCloudError] = useState('')
  const patchCloud = (fields) => setCloudForm((current) => ({ ...current, ...fields }))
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
  const syncLabel = sync.status === 'off' || !cloud.roomKey ? '本机模式' : sync.status === 'syncing' ? '同步中' : sync.status === 'error' ? '同步失败' : '已同步'
  // 状态摘要按状态着色：失败一眼可见，同步中是品牌色，已同步是成功绿。
  const syncTone = sync.status === 'error' ? 'is-error' : sync.status === 'syncing' ? 'is-syncing' : sync.status === 'ok' ? 'is-ok' : ''

  const add = () => {
    const { document: next, profile: created } = addProfile(document, newName)
    if (commit(next)) {
      touch('profile', created.id)
      setNewName('')
    }
  }

  const rename = (entry) => {
    const name = nameDraft.trim()
    if (name && commit(withProfile(document, { ...entry, name }))) touch('profile', entry.id)
    setRenameId('')
  }

  const remove = (entry) => {
    if (confirmId !== entry.id) {
      setConfirmId(entry.id)
      return
    }
    setConfirmId('')
    if (commit(withoutProfile(document, entry.id)) && device.defaultProfileId === entry.id) updateDevice({ defaultProfileId: '' })
  }

  // 低频操作收进「更多」：一行只留「切换」和 ⋯，和周计划的方案管理一个做法。菜单也走弹层栈，返回键先关它。
  const openMenu = (entry, isDefault) => {
    const options = [
      { value: 'rename', label: '重命名' },
      { value: 'default', label: isDefault ? '取消默认进入' : '设为默认进入' },
    ]
    if (document.profiles.length > 1) options.push({ value: 'delete', label: '删除', sub: '删除后无法恢复' })
    setMenu({
      title: entry.name,
      options,
      onPick: (action) => {
        if (action === 'rename') {
          setRenameId(entry.id)
          setNameDraft(entry.name)
        } else if (action === 'default') updateDevice({ defaultProfileId: isDefault ? '' : entry.id })
        else setConfirmId(entry.id)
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

  const onFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      setPreview({ text, summary: summarize(parseBackup(text)) })
      setImportError('')
    } catch (error) {
      setPreview(null)
      setImportError(error.message)
    }
  }

  const confirmImport = () => {
    if (importText(preview.text)) {
      setPreview(null)
      onClose()
    }
  }

  const connect = async () => {
    if (!cloudForm.passphrase.trim()) {
      setCloudError('请先填写自定义口令')
      return
    }
    setCloudError('')
    await connectCloud({ ...cloudForm, keep: false })
    patchCloud({ passphrase: '' })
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
                  {/* 组数在下面的「备份与恢复」行里已经写了，这里不再重复一遍。 */}
                  <span className="t-sub">{`当前训练人${document.profiles.length > 1 ? ` · 共 ${document.profiles.length} 人` : ''}`}</span>
                </span>
                <Icon name="chevron" size={16} />
              </button>
              <section className="group">
                <h3 className="t-sub group-title">通用</h3>
                <ul className="list-group">
                  {row('数据与同步', syncLabel, 'sync', syncTone)}
                  {/* 外观整行仅排版；只有内部浮片是交互控件，按压或滑动不高亮父行。 */}
                  <li>
                    <div className="list-row list-row--passive">
                      <span className="list-main"><span className="list-title">外观</span></span>
                      <ChipGroup label="外观" variant="compact" value={device.theme} onPick={(value) => updateDevice({ theme: value })}
                        items={THEMES.map(([value, label]) => ({ value, label }))} />
                    </div>
                  </li>
                  {row('备份与恢复', `${countProfileRecords(document, profile.id).sets} 组`, 'backup')}
                </ul>
              </section>
              <section className="group">
                <h3 className="t-sub group-title">其他</h3>
                <ul className="list-group">{row('关于 Easy Pro', `v${version}`, 'about')}</ul>
              </section>
            </>
          )}

          {view === 'profiles' && (
            <section className="group">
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
                            <button type="button" className="text-btn" onClick={() => rename(entry)}>保存</button>
                          ) : confirmId === entry.id ? (
                            <>
                              <button type="button" className="text-btn is-danger is-confirm" onClick={() => remove(entry)}>确认删除</button>
                              <button type="button" className="text-btn" onClick={() => setConfirmId('')}>取消</button>
                            </>
                          ) : (
                            <>
                              {entry.id !== profile.id && <button type="button" className="text-btn" onClick={() => switchProfile(entry.id)}>切换</button>}
                              <button type="button" className="icon-btn is-quiet" onClick={() => openMenu(entry, isDefault)} aria-label={`${entry.name} 更多操作`}><Icon name="more" size={18} /></button>
                            </>
                          )}
                        </div>
                      </div>
                      {confirmId === entry.id && (
                        <p className="hint list-hint">将清除 {counts.sets} 组、{counts.sports} 条其它运动、{counts.bodyStats} 条身体指标和 {counts.plans} 套周计划，删除后无法恢复。</p>
                      )}
                    </li>
                  )
                })}
              </ul>
              <div className="row">
                <input className="input" value={newName} placeholder="新档案名字" aria-label="新档案名字" onChange={(event) => setNewName(event.target.value)} />
                <button type="button" className="btn btn-ghost" disabled={!newName.trim()} onClick={add}>新增档案</button>
              </div>
            </section>
          )}

          {view === 'sync' && (
            <section className="group">
              <ul className="list-group">
                <li>
                  <p className={`sync-line sync-${sync.status}`}><span className="sync-dot" aria-hidden="true" />{statusText}</p>
                </li>
                {cloud.roomKey && sync.status === 'ok' ? (
                  <li className="sync-quiet-action"><button type="button" className="text-btn" onClick={syncNow}>立即同步</button></li>
                ) : (
                  <li>
                    <button type="button" className="list-row" disabled={sync.status === 'syncing'} onClick={cloud.roomKey ? syncNow : enableDefaultCloud}>
                      <span className="list-main"><span className="list-title">{!cloud.roomKey ? '开启自动同步' : sync.status === 'error' ? '重新同步' : sync.status === 'syncing' ? '正在同步…' : '立即同步'}</span></span>
                      <span className="list-side"><Icon name="sync" size={18} /></span>
                    </button>
                  </li>
                )}
              </ul>
              <details className="more">
                <summary><Icon name="chevron" size={16} /> 高级设置</summary>
                <div className="stack">
                  <label className="field">
                    <span>同步地址</span>
                    <input className="input" type="url" value={cloudForm.endpoint} placeholder="https://xxxx.supabase.co" onChange={(event) => patchCloud({ endpoint: event.target.value })} />
                  </label>
                  <label className="field">
                    <span>匿名密钥</span>
                    <input className="input" type="text" value={cloudForm.anonKey} onChange={(event) => patchCloud({ anonKey: event.target.value })} />
                  </label>
                  <label className="field">
                    <span>自定义同步口令</span>
                    <input className="input" type="password" value={cloudForm.passphrase} placeholder="两台手机填同一个即可隔离" onChange={(event) => patchCloud({ passphrase: event.target.value })} />
                  </label>
                  {cloudError && <p className="error">{cloudError}</p>}
                  <div className="row wrap">
                    <button type="button" className="btn btn-ghost" onClick={connect}>用自定义口令同步</button>
                    <button type="button" className="btn btn-ghost" onClick={enableDefaultCloud}>恢复默认共享</button>
                    <button type="button" className="btn btn-danger" disabled={!cloud.roomKey} onClick={disconnectCloud}>停用云同步</button>
                  </div>
                </div>
              </details>
            </section>
          )}

          {view === 'backup' && (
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
              {importError && <p className="error">{importError}</p>}
              {preview && (
                <div className="preview">
                  <p>
                    将导入 {preview.summary.profiles.length} 个档案（{preview.summary.profiles.map((entry) => `${entry.name} ${entry.sets} 组`).join('、') || '无'}）、
                    共 {preview.summary.sets} 组、{preview.summary.movements} 个自定义动作。导入会替换本机全部数据。
                  </p>
                  <div className="row wrap">
                    <button type="button" className="btn btn-ghost" onClick={() => exportFile(document)}>先导出当前备份</button>
                    <button type="button" className="btn btn-danger is-confirm" onClick={confirmImport}>确认替换本机数据</button>
                    <button type="button" className="btn btn-ghost" onClick={() => setPreview(null)}>取消</button>
                  </div>
                </div>
              )}
            </section>
          )}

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
