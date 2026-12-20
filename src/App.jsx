import { Suspense, lazy, useEffect, useRef, useState } from 'react'

import BodySheet from './components/BodySheet.jsx'
import Chrome from './components/Chrome.jsx'
import DataSheets from './components/DataSheets.jsx'
import DateSheet from './components/DateSheet.jsx'
import PickerSheet from './components/PickerSheet.jsx'
import PlanImportSheet from './components/PlanImportSheet.jsx'
import ReplaceSheet from './components/ReplaceSheet.jsx'
import SetSheet from './components/SetSheet.jsx'
import SportSheet from './components/SportSheet.jsx'
import { showToast } from './components/toast.js'
import { replacementChoice } from './core/equipment.js'
import { trainingHaptic } from './core/trainingFeedback.js'
import { localDate, rolloverDay } from './core/date.js'
import { useLayerStack } from './hooks/useLayerStack.js'
import { useSwipeTrack } from './hooks/useSwipeTrack.js'
import DataPage from './pages/DataPage.jsx'
import SettingsDrawer from './pages/SettingsDrawer.jsx'
import TrainingPage, { TrainingTabs } from './pages/TrainingPage.jsx'
import { rememberSubstitution } from './state/session.js'
import { useStore } from './state/StoreContext.jsx'

// 地图页连同 58KB 的平面图按需加载：首屏只等主包，开屏不再多等这一块。
const MapPage = lazy(() => import('./pages/MapPage.jsx'))

const THEME_COLORS = { light: '#F6F4EF', dark: '#151311' }
const TAB_SCREEN = { training: 0, map: 2, data: 3 }
const SCREEN_TAB = ['training', 'training', 'map', 'data']

/** 从地图开始记组：带上训练页正在看的那一天——补录历史时不能悄悄记到系统今天。 */
export const startSetFromMap = (day, equipmentId, movementId) => ({ movementId, equipmentId, day: day || localDate() })

/**
 * 「去地图自选其他器械」：换器械弹层和可能压在它下面的记组弹层一起关掉（不关的话记组会盖住地图和顶部提示条），
 * 并带走还原记组所需的全部上下文：来自修改已有组的 editId、用户在记组里改过的日期 day。
 */
export const beginMapPick = ({ close, pending, day }) => {
  close('replace')
  close('set')
  return { movementId: pending.movementId, title: pending.title || '', day: pending.day || day || localDate(), editId: pending.editId || '' }
}

/** 地图选定器械后还原记组上下文：修改已有组的那一路回来仍是「修改」，日期沿用带过来的那一天。 */
export const pickedSetContext = (pending, equipmentId) => ({
  movementId: pending.movementId,
  equipmentId,
  day: pending.day,
  ...(pending.editId ? { editId: pending.editId } : {}),
})

/** 应用壳：4 屏横向轨道（今日 / 周计划 / 地图 / 数据）+ 一组弹层（全部走弹层栈，系统返回键先关最上层）。 */
export default function App() {
  const { document: trainingDocument, device, profile, updateDevice } = useStore()
  const layers = useLayerStack()
  const { open, close, isOpen, isMounted, anyOpen } = layers
  const [screen, setScreen] = useState(0)
  const [day, setDay] = useState(() => localDate())
  const [mapFocus, setMapFocus] = useState(null)
  // 换器械弹窗里点「去地图自选」后的选择态：地图顶部挂一行提示，选中器械即记住替换并直接进记组。
  const [mapPick, setMapPick] = useState(null)
  const [setCtx, setSetCtx] = useState(null)
  const setSequence = useRef(0)
  const [trainingFeedback, setTrainingFeedback] = useState(null)
  const [replaceCtx, setReplaceCtx] = useState(null)
  const [sportCtx, setSportCtx] = useState(null)
  const [bodyCtx, setBodyCtx] = useState(null)
  const [picker, setPicker] = useState(null)
  const pickerSequence = useRef(0)
  const [dateCtx, setDateCtx] = useState(null)
  const [chart, setChart] = useState(null)
  const chartSequence = useRef(0)
  // AI 模板导入弹层由 App 统一挂载（走弹层栈）：系统返回键先关它，横滑也由 anyOpen 锁住。
  const [planImport, setPlanImport] = useState(null)

  const goScreen = (next) => {
    if (next !== 2) {
      setMapFocus(null)
      setMapPick(null)
    }
    setScreen(next)
  }
  const trainingNav = useRef(null)
  const updateNavProgress = (progress, following) => {
    const node = trainingNav.current
    if (!node) return
    node.dataset.following = String(following)
    node.style.setProperty('--tab-progress', String(Math.max(0, Math.min(1, progress))))
  }
  const swipe = useSwipeTrack({ count: 4, index: screen, onIndex: goScreen, locked: anyOpen, onProgress: updateNavProgress })

  // 网页首帧挂载完就告诉原生：带小人的系统开屏可以退场了（原生另有 1.5s 超时兜底，弱网也不会卡死）。
  useEffect(() => {
    window.EasyProShell?.markReady?.()
  }, [])

  // 首屏挂载后空闲时静默预取地图页：首次滑进地图不会现场解析大块 SVG 把滑屏动画卡在半路。
  useEffect(() => {
    const load = () => { import('./pages/MapPage.jsx').catch(() => {}) }
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(load)
      return () => cancelIdleCallback?.(id)
    }
    const timer = setTimeout(load, 1200)
    return () => clearTimeout(timer)
  }, [])

  // 跨夜：隔夜没杀后台时，切回前台发现系统日期已经变了、而页面还停在旧的「今天」，自动跟到新的一天；
  // 正在补录历史日期的一律不动。
  const todayRef = useRef(localDate())
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return
      const now = localDate()
      const previous = todayRef.current
      if (now === previous) return
      todayRef.current = now
      setDay((current) => rolloverDay(previous, current, now))
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const theme = device.theme === 'system' ? (media.matches ? 'dark' : 'light') : device.theme
      document.documentElement.dataset.theme = theme
      // 浏览器 / PWA 的 theme-color 与原生壳的系统栏颜色一起跟随主题。
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme] || THEME_COLORS.light)
      window.EasyProShell?.setTheme?.(theme)
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [device.theme])

  // 换人后，地图上「设为当前替换器械」不能再指向上一位的动作。
  useEffect(() => {
    setMapFocus(null)
    setMapPick(null)
  }, [profile.id])

  // 反馈只属于当前训练人、日期与可见训练页，离开即丢弃，不在返回时重播。
  useEffect(() => { setTrainingFeedback(null) }, [profile.id, day, screen])
  useEffect(() => {
    if (!trainingFeedback) return
    const timer = setTimeout(() => setTrainingFeedback((current) => current === trainingFeedback ? null : current), trainingFeedback.label || trainingFeedback.dayComplete ? 2400 : 550)
    return () => clearTimeout(timer)
  }, [trainingFeedback])

  const onTrainingSaved = (event, ordinaryMessage) => {
    if (!event || event.profileId !== profile.id) {
      showToast(ordinaryMessage)
      return
    }
    trainingHaptic(event)
    if (screen === 0 && day === event.day && event.rowVisible) setTrainingFeedback(event)
    else showToast(event.label || ordinaryMessage)
  }

  const openSet = (ctx) => {
    setTrainingFeedback(null)
    setSetCtx({ ...ctx, nonce: ++setSequence.current })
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
  const openChart = (entry) => {
    setChart({ ...entry, nonce: ++chartSequence.current })
    open('chart')
  }
  // 通用选择器也走弹层栈：系统返回键先关它，页面不用各自管开关。
  const openPicker = (config) => {
    setPicker({ ...config, nonce: ++pickerSequence.current })
    open('picker')
  }
  // 日期选择同样走弹层栈；nonce 只用来让每次打开都重建弹层，翻到的月份不会停在上一回。
  const openDate = (config) => {
    setDateCtx({ ...config, nonce: Date.now() })
    open('date')
  }
  // AI 模板导入（整周 / 单日共用一个弹层）也走弹层栈；页面只管把上下文交给 App，导入成功的收尾由调用方自己接。
  const openPlanImport = (config) => {
    setPlanImport({ ...config, nonce: Date.now() })
    open('planImport')
  }

  // 带上正在看的那一天：补录历史时从地图设的替换器械要记到那一天，不能悄悄记到今天。
  const locate = (equipmentId, moveId = '') => {
    setMapFocus({ equipmentId, moveId, day, nonce: Date.now() })
    setScreen(2)
  }

  const useAsReplacement = (equipmentId) => {
    const moveId = mapFocus?.moveId
    if (!moveId || !replacementChoice(equipmentId, moveId)?.sameMove) return
    updateDevice({ subs: rememberSubstitution(device, profile.id, mapFocus.day || localDate(), moveId, equipmentId) })
    setMapFocus(null)
    close('equipment')
    setScreen(0)
  }

  const pickReplacement = (equipmentId, movementId) => {
    if (!replaceCtx) return
    const choice = replacementChoice(equipmentId, replaceCtx.movementId, movementId)
    if (!choice || (!choice.sameMove && replaceCtx.editId)) return
    close('replace')
    if (choice.sameMove) replaceCtx.onPick(equipmentId)
    else openSet({ movementId: choice.movementId, equipmentId, day: replaceCtx.day || day })
  }

  // 换器械弹窗里的「去地图自选其他器械」：关掉弹层、切到地图进入替换器械选择态。
  const pickFromMap = () => {
    const pending = replaceCtx
    if (!pending) return
    setMapPick({ ...beginMapPick({ close, pending, day }), nonce: Date.now() })
    setScreen(2)
  }

  // 选择态下在地图确认使用这台器械：记住为当日替换，并直接进记组（用正在看的那一天）。
  const usePickedEquipment = (equipmentId, movementId) => {
    const pending = mapPick
    if (!pending) return
    const choice = replacementChoice(equipmentId, pending.movementId, movementId)
    if (!choice || (!choice.sameMove && pending.editId)) {
      showToast('请选择支持原动作的器械')
      return
    }
    // 从编辑页去地图选器械期间，记录也可能被另一台设备删除。
    // 不为已失效的编辑目标写入替换设置；返回同一记组入口显示不可用提示。
    if (choice.sameMove && (!pending.editId || trainingDocument.sets.some((set) => set.id === pending.editId && set.profileId === profile.id))) {
      updateDevice({ subs: rememberSubstitution(device, profile.id, pending.day, pending.movementId, equipmentId) })
    }
    setMapPick(null)
    close('equipment')
    setScreen(0)
    openSet(choice.sameMove ? pickedSetContext(pending, equipmentId) : startSetFromMap(pending.day, equipmentId, choice.movementId))
  }

  return (
    <Chrome tab={SCREEN_TAB[screen]} onTab={(tab) => goScreen(TAB_SCREEN[tab])} onOpenSettings={() => open('settings')}>
      <TrainingTabs active={screen} onScreen={goScreen} navRef={trainingNav} />
      <div className="track" ref={swipe.ref} {...swipe.handlers} style={{ '--screen': screen }}>
        <TrainingPage feedback={screen === 0 ? trainingFeedback : null} screen={screen} layers={layers} day={day} onDay={setDay} onLocate={locate} onOpenSet={openSet} onOpenReplace={openReplace} onOpenSport={openSport} openPicker={openPicker} openDate={openDate} openPlanImport={openPlanImport} />
        <section className="panel" data-screen="map" inert={screen !== 2} aria-hidden={screen !== 2}>
          <Suspense fallback={<div className="map-page map-loading" role="status">正在加载地图…</div>}>
            <MapPage
              focus={mapFocus}
              layers={layers}
              pick={mapPick}
              onCancelPick={() => {
                setMapPick(null)
                setScreen(0)
              }}
              onStartSet={(equipmentId, movementId) => (mapPick ? usePickedEquipment(equipmentId, movementId) : openSet(startSetFromMap(mapFocus?.day || localDate(), equipmentId, movementId)))}
              onUseAsReplacement={(equipmentId) => (mapPick ? usePickedEquipment(equipmentId) : useAsReplacement(equipmentId))}
            />
          </Suspense>
        </section>
        <section className="panel" data-screen="data" inert={screen !== 3} aria-hidden={screen !== 3}>
          <DataPage
            onOpenBody={openBody}
            onOpenBodyDetail={() => open('bodyDetail')}
            onOpenHistory={() => open('history')}
            onOpenGrowth={() => open('growth')}
            onOpenChart={openChart}
          />
        </section>
      </div>
      {/* 数据页弹层必须在轨道外，且排在编辑弹层之前：从历史 / 身体数据点进去的编辑面板才能浮在最上层。 */}
      <DataSheets
        layers={layers}
        chart={chart}
        onCloseChart={() => close('chart')}
        onOpenChart={openChart}
        onOpenSet={openSet}
        onOpenSport={openSport}
        onOpenBody={openBody}
      />
      {/* 弹层用 isMounted 挂载：关掉后还会多留一小会儿播退场动画，open 则告诉它现在该不该退场。 */}
      {isMounted('settings') && <SettingsDrawer open={isOpen('settings')} layers={layers} onClose={() => close('settings')} />}
      {isMounted('set') && setCtx && (
        <SetSheet
          key={`${setCtx.editId || setCtx.movementId}:${setCtx.equipmentId || ''}:${setCtx.nonce}`}
          ctx={setCtx}
          open={isOpen('set')}
          openPicker={openPicker}
          openDate={openDate}
          onClose={() => close('set')}
          onReplace={openReplace}
          onTrainingSaved={onTrainingSaved}
        />
      )}
      {isMounted('picker') && picker && <PickerSheet key={picker.nonce} {...picker} open={isOpen('picker')} onClose={() => close('picker')} />}
      {isMounted('date') && dateCtx && (
        <DateSheet key={dateCtx.nonce} value={dateCtx.value} onPick={dateCtx.onPick} open={isOpen('date')} onClose={() => close('date')} />
      )}
      {isMounted('replace') && replaceCtx && <ReplaceSheet ctx={replaceCtx} open={isOpen('replace')} onClose={() => close('replace')} onPick={pickReplacement} onPickFromMap={pickFromMap} />}
      {isMounted('planImport') && planImport && (
        <PlanImportSheet
          key={planImport.nonce}
          mode={planImport.mode}
          weekday={planImport.weekday}
          scheme={planImport.scheme}
          open={isOpen('planImport')}
          onClose={() => close('planImport')}
          onImported={planImport.onImported}
        />
      )}
      {isMounted('sport') && sportCtx && <SportSheet ctx={sportCtx} open={isOpen('sport')} onClose={() => close('sport')} openDate={openDate} />}
      {isMounted('body') && bodyCtx && <BodySheet ctx={bodyCtx} open={isOpen('body')} onClose={() => close('body')} openDate={openDate} />}
    </Chrome>
  )
}
