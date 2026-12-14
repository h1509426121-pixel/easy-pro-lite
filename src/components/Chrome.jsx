import { useState } from 'react'

import { useStore } from '../state/StoreContext.jsx'
import Icon from './Icon.jsx'
import { syncErrorText } from './syncText.js'

const TABS = [
  { id: 'training', label: '训练', icon: 'dumbbell' },
  { id: 'map', label: '地图', icon: 'pin' },
  { id: 'data', label: '数据', icon: 'chart' },
]

/** 全局壳：页面大标题 + 设置入口（切人已收进设置）；底部固定 3 个主 Tab；只在同步失败或存储告警时弹提示条。 */
export default function Chrome({ tab, onTab, onOpenSettings, headExtra, children }) {
  const { sync, warning, notice, setNotice, dismissWarning } = useStore()
  const [hiddenSyncError, setHiddenSyncError] = useState('')
  const syncError = sync.status === 'error' ? syncErrorText(sync.message) : ''
  const message = notice || warning || (syncError && syncError !== hiddenSyncError ? syncError : '')
  const title = TABS.find((item) => item.id === tab)?.label || ''

  const dismiss = () => {
    if (notice) setNotice('')
    else if (warning) dismissWarning()
    else setHiddenSyncError(syncError)
  }

  return (
    <div className="app">
      <header className="page-head">
        <h1 className="t-title">{title}</h1>
        {headExtra && <div className="head-extra">{headExtra}</div>}
        <div className="head-actions">
          <button type="button" className="icon-btn" onClick={onOpenSettings} aria-label="设置"><Icon name="gear" size={22} /></button>
        </div>
      </header>
      {message && (
        <div className="banner" role="status">
          <span>{message}</span>
          <button type="button" className="btn btn-ghost" onClick={dismiss}>知道了</button>
        </div>
      )}
      <main className="page">{children}</main>
      <nav className="tabs" aria-label="主导航">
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
      </nav>
    </div>
  )
}
