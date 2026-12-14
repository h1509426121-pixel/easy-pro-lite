import { useStore } from '../state/StoreContext.jsx'
import Icon from './Icon.jsx'

const TABS = [
  { id: 'training', label: '训练', icon: 'dumbbell' },
  { id: 'map', label: '地图', icon: 'pin' },
  { id: 'data', label: '数据', icon: 'chart' },
]

const SYNC_LABEL = { off: '本机', idle: '待同步', syncing: '同步中', ok: '已同步', error: '同步失败' }

/** 全局壳：顶部当前训练人（一键切人）+ 同步状态 + 设置；底部固定 3 个主 Tab。 */
export default function Chrome({ tab, onTab, onOpenSettings, children }) {
  const { profiles, profile, switchProfile, sync, warning, notice, setNotice, dismissWarning } = useStore()
  const index = profiles.findIndex((entry) => entry.id === profile.id)
  const next = profiles.length > 1 ? profiles[(index + 1) % profiles.length] : null
  const message = notice || warning

  return (
    <div className="app">
      <header className="topbar">
        <button type="button" className="who" onClick={() => next && switchProfile(next.id)} disabled={!next}>
          <span className="avatar" aria-hidden="true">{profile.name.slice(0, 1)}</span>
          <span className="who-text">
            <strong>{profile.name}</strong>
            {next && <small>点一下切到 {next.name}</small>}
          </span>
        </button>
        <span className={`sync sync-${sync.status}`} title={sync.message}>{SYNC_LABEL[sync.status]}</span>
        <button type="button" className="btn btn-ghost topbar-settings" onClick={onOpenSettings}><Icon name="gear" size={18} /> 设置</button>
      </header>
      {message && (
        <div className="banner" role="status">
          <span>{message}</span>
          <button type="button" className="btn btn-ghost" onClick={() => (notice ? setNotice('') : dismissWarning())}>知道了</button>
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
