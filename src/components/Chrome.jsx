import { useEffect, useState } from 'react'

import { useStore } from '../state/StoreContext.jsx'
import { orphanRecoveryCount, orphanRecoveryMessage } from '../core/orphanRecovery.js'
import Icon from './Icon.jsx'
import { syncErrorText } from './syncText.js'

const TABS = [
  { id: 'map', label: '地图', icon: 'pin' },
  { id: 'training', label: '训练', icon: 'dumbbell' },
  { id: 'data', label: '数据', icon: 'chart' },
]

/** 顶栏切人：只有一位训练人时不出现；否则点一下切到下一位（按列表顺序循环）。 */
export const nextProfile = (profiles, currentId) => {
  if (profiles.length < 2) return null
  return profiles[(profiles.findIndex((item) => item.id === currentId) + 1) % profiles.length]
}

/** 胶囊文字：默认只放当前训练人的首字，窄屏也占不了多少宽度；有人首字相同就改成前两个字，免得两位长得一模一样分不出谁是谁。 */
export const pillText = (profiles, id) => {
  const chars = [...(profiles.find((entry) => entry.id === id)?.name || '').trim()]
  if (!chars.length) return '?'
  const others = profiles.filter(entry => entry.id !== id).map(entry => String(entry.name || '').trim())
  for(let length=1;length<=chars.length;length++) {
    const prefix=chars.slice(0,length).join('')
    if (!others.some(name=>name.startsWith(prefix))) return prefix
  }
  // Identical display names are not identity; a local ordinal only distinguishes
  // these visible choices, without affecting authorization or stored IDs.
  return chars.join('') + ' ' + (profiles.findIndex(entry=>entry.id===id)+1)
}

/** 全局壳：页面大标题 + 极简切人胶囊 + 设置入口；底部固定 3 个主 Tab；只在同步失败或存储告警时弹提示条。 */
export default function Chrome({ tab, onTab, onOpenSettings, onOpenTrainingSelector, accountName, accountOwnerId, accountSyncWarning = '', friendTrial = false, recordingTarget, children }) {
  const { sync, warning, notice, setNotice, dismissWarning, document, profile, switchProfile } = useStore()
  const [hiddenSyncError, setHiddenSyncError] = useState('')
  const [hiddenAccountSyncWarning, setHiddenAccountSyncWarning] = useState('')
  const accountWarning = typeof accountSyncWarning === 'string' ? accountSyncWarning.trim() : ''
  // Acknowledging a warning does not hide a later occurrence, even when the
  // message is the same. Switching verified owners also resets the dismissal.
  useEffect(() => { setHiddenAccountSyncWarning('') }, [accountWarning, accountOwnerId])
  const visibleAccountSyncWarning = accountWarning && accountWarning !== hiddenAccountSyncWarning ? accountWarning : ''
  const [hiddenRecoveryCount, setHiddenRecoveryCount] = useState(0)
  // Dismiss a continuing outage, not every future outage with the same wording.
  useEffect(() => { if (sync.status === 'ok' || sync.status === 'off') setHiddenSyncError('') }, [sync.status])
  const syncError = sync.status === 'error' ? syncErrorText(sync.message) : ''
  const visibleSyncError = syncError && syncError !== hiddenSyncError ? syncError : ''
  const recoveryCount = orphanRecoveryCount(document)
  const recoveryMessage = recoveryCount > hiddenRecoveryCount
    ? orphanRecoveryMessage(document) + ' 设置 → 账号与备份 → 导出备份文件。' : ''
  const message = notice || warning || visibleSyncError || visibleAccountSyncWarning || recoveryMessage
  const title = TABS.find((item) => item.id === tab)?.label || ''
  const next = nextProfile(document.profiles, profile.id)
  // A verified login name is stable even if the profile nickname changes.
  // Never make the login name look like the recording target of a shared pair.
  const ownAccount = !next && typeof accountName === 'string' && accountName.trim() && (!accountOwnerId || accountOwnerId === profile.id)
  const accountAction = onOpenTrainingSelector || onOpenSettings

  const dismiss = () => {
    if (notice) setNotice('')
    else if (warning) dismissWarning()
    else if (visibleSyncError) setHiddenSyncError(syncError)
    else if (visibleAccountSyncWarning) setHiddenAccountSyncWarning(accountWarning)
    else setHiddenRecoveryCount(recoveryCount)
  }

  return (
    <div className="app">
      <header className="page-head">
        <div className="head-main">
          <h1 className="t-title motion-title" aria-label={title}>
            {TABS.map((item, index) => (
              <span key={item.id} aria-hidden="true" className="motion-title-word" data-current={item.id === tab} style={{ '--title-offset': `${Math.sign(index - TABS.findIndex((entry) => entry.id === tab)) * 8}px` }}>{item.label}</span>
            ))}
          </h1>
          <div className="head-actions">
            {recordingTarget ? (
              <button type="button" className="switch-pill account-pill" onClick={onOpenTrainingSelector} aria-label={'给谁记，当前：'+recordingTarget.label}>
                <span className="profile-pill-name">给谁记：{recordingTarget.label}</span><Icon name="chevronDown" size={14}/>
              </button>
            ) : ownAccount ? (
              <button type="button" className="switch-pill account-pill" onClick={accountAction} aria-label={`我的账号：${accountName}`} title={accountName}>
                <span className="profile-pill-name">{accountName}</span><Icon name="chevronDown" size={14}/>
              </button>
            ) : (next || onOpenTrainingSelector) && (
              <button type="button" className="switch-pill" onClick={next ? (() => switchProfile(next.id)) : onOpenTrainingSelector} aria-label={`切换训练人，当前：${profile.name}`} title={profile.name}>
                <span key={profile.id} className="profile-pill-name">{pillText(document.profiles, profile.id)}</span><Icon name="chevronDown" size={14} />
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onOpenSettings} aria-label="设置"><Icon name="gear" size={22} /></button>
          </div>
        </div>
      </header>
      {message && (
        <div className="banner" role="status">
          <span>{message}</span>
          <button type="button" className="btn btn-ghost" onClick={dismiss}>知道了</button>
        </div>
      )}
      <main className="page" data-friend-trial={friendTrial ? "true" : undefined}>{children}</main>
      {!recordingTarget||recordingTarget.own ? <nav className="tabs" aria-label="主导航">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={item.id === tab ? 'tab is-active' : 'tab'}
            aria-current={item.id === tab ? 'page' : undefined}
            onClick={() => onTab(item.id)}
          >
            <Icon name={item.icon} size={22} />
            {item.label}
          </button>
        ))}
      </nav> : null}
    </div>
  )
}
