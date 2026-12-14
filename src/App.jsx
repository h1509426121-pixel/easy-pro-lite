import { useEffect, useState } from 'react'

import BodySheet from './components/BodySheet.jsx'
import Chrome from './components/Chrome.jsx'
import PickerSheet from './components/PickerSheet.jsx'
import ReplaceSheet from './components/ReplaceSheet.jsx'
import SetSheet from './components/SetSheet.jsx'
import SportSheet from './components/SportSheet.jsx'
import { localDate } from './core/date.js'
import { useLayerStack } from './hooks/useLayerStack.js'
import DataPage from './pages/DataPage.jsx'
import MapPage from './pages/MapPage.jsx'
import SettingsDrawer from './pages/SettingsDrawer.jsx'
import TrainingPage from './pages/TrainingPage.jsx'
import { rememberSubstitution } from './state/session.js'
import { useStore } from './state/StoreContext.jsx'

/** 应用壳：3 个主 Tab + 一组弹层（全部走弹层栈，系统返回键先关最上层）。 */
export default function App() {
  const { device, profile, updateDevice } = useStore()
  const layers = useLayerStack()
  const { open, close, isOpen } = layers
  const [tab, setTab] = useState('training')
  const [day, setDay] = useState(() => localDate())
  const [mapFocus, setMapFocus] = useState(null)
  const [setCtx, setSetCtx] = useState(null)
  const [replaceCtx, setReplaceCtx] = useState(null)
  const [sportCtx, setSportCtx] = useState(null)
  const [bodyCtx, setBodyCtx] = useState(null)
  const [picker, setPicker] = useState(null)

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      document.documentElement.dataset.theme = device.theme === 'system' ? (media.matches ? 'dark' : 'light') : device.theme
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [device.theme])

  const openSet = (ctx) => {
    setSetCtx(ctx)
    open('set')
  }
  const openReplace = (ctx) => {
    setReplaceCtx(ctx)
    open('replace')
  }
  const openSport = (ctx) => {
    setSportCtx(ctx)
    open('sport')
  }
  const openBody = (ctx) => {
    setBodyCtx(ctx)
    open('body')
  }

  // 通用选择器也走弹层栈：系统返回键先关它，页面不用各自管开关。
  const openPicker = (config) => {
    setPicker(config)
    open('picker')
  }

  const switchTab = (next) => {
    if (next !== 'map') setMapFocus(null)
    setTab(next)
  }

  const locate = (equipmentId, moveId = '') => {
    setMapFocus({ equipmentId, moveId, nonce: Date.now() })
    setTab('map')
  }

  const useAsReplacement = (equipmentId) => {
    const moveId = mapFocus?.moveId
    if (!moveId) return
    updateDevice({ subs: rememberSubstitution(device, profile.id, localDate(), moveId, equipmentId) })
    setMapFocus(null)
    close('equipment')
    setTab('training')
  }

  const pickReplacement = (equipmentId) => {
    close('replace')
    replaceCtx?.onPick(equipmentId)
  }

  return (
    <Chrome tab={tab} onTab={switchTab} onOpenSettings={() => open('settings')}>
      {tab === 'training' && (
        <TrainingPage day={day} onDay={setDay} onLocate={locate} onOpenSet={openSet} onOpenReplace={openReplace} onOpenSport={openSport} openPicker={openPicker} />
      )}
      {tab === 'map' && (
        <MapPage
          focus={mapFocus}
          layers={layers}
          onStartSet={(equipmentId, movementId) => openSet({ movementId, equipmentId, day: localDate() })}
          onUseAsReplacement={useAsReplacement}
        />
      )}
      {tab === 'data' && <DataPage layers={layers} onOpenSet={openSet} onOpenSport={openSport} onOpenBody={openBody} />}
      {isOpen('settings') && <SettingsDrawer onClose={() => close('settings')} />}
      {isOpen('set') && setCtx && (
        <SetSheet
          key={`${setCtx.editId || setCtx.movementId}:${setCtx.equipmentId || ''}:${setCtx.nonce || 0}`}
          ctx={setCtx}
          openPicker={openPicker}
          onClose={() => close('set')}
          onReplace={(info) => openReplace({ ...info, onPick: (equipmentId) => setSetCtx((current) => ({ ...current, equipmentId, nonce: Date.now() })) })}
        />
      )}
      {isOpen('picker') && picker && <PickerSheet {...picker} onClose={() => close('picker')} />}
      {isOpen('replace') && replaceCtx && <ReplaceSheet ctx={replaceCtx} onClose={() => close('replace')} onPick={pickReplacement} />}
      {isOpen('sport') && sportCtx && <SportSheet ctx={sportCtx} onClose={() => close('sport')} />}
      {isOpen('body') && bodyCtx && <BodySheet ctx={bodyCtx} onClose={() => close('body')} />}
    </Chrome>
  )
}
