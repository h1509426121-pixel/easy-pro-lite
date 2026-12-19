// 原生系统栏只消费最终颜色；实际弹层的 DOM 顺序、CSS 主题和遮罩仍是唯一来源。
const SELECTOR = '.sheet-backdrop, .drawer-backdrop'

export function parseChromeColor(value) {
  const text = String(value || '').trim()
  if (text === 'transparent') return [0, 0, 0, 0]
  // Vite 压缩后自定义属性可能是 #fff 或带透明度的 #1f1b1866，而不是原始 rgba()。
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text)
  if (hex) {
    const digits = hex[1].length <= 4 ? [...hex[1]].map(digit => digit.repeat(2)).join('') : hex[1]
    const rgb = [0, 2, 4].map(i => parseInt(digits.slice(i, i + 2), 16))
    return rgb.concat(digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1)
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(text)
  if (!rgb) return null
  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(rgb[4])))]
}

const hex = color => '#' + color.slice(0, 3).map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('').toUpperCase()
const blend = (base, overlay) => base.slice(0, 3).map((channel, i) => channel * (1 - overlay[3]) + overlay[i] * overlay[3]).concat(1)

export function resolveSystemBars(bg, surface, layers) {
  let top = parseChromeColor(bg), bottom = parseChromeColor(surface)
  if (!top || !bottom) return null
  for (const layer of layers) {
    const shade = parseChromeColor(layer.shade)
    if (!shade) continue
    if (layer.kind === 'drawer' && layer.fullWidth) {
      top = parseChromeColor(bg)
      bottom = parseChromeColor(bg)
    } else {
      top = blend(top, shade)
      // Sheet 自身铺到底部，不能把底部导航栏简单地和状态栏一起压暗。
      bottom = layer.kind === 'sheet' && layer.fullWidth ? parseChromeColor(surface) : blend(bottom, shade)
    }
  }
  return { top: hex(top), bottom: hex(bottom) }
}

// 只监听 body 直属 portal 的增删/退场类与主题属性，避免训练列表每次渲染都跨 JS 桥。
export function installSystemBars(win = window, doc = document) {
  if (typeof win.EasyProShell?.setSystemBars !== 'function') return () => {}
  let last = null
  let previousCount = 0
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)')
  const update = (instant = false) => {
    const root = win.getComputedStyle(doc.documentElement)
    const layers = [...doc.body.querySelectorAll(SELECTOR)].filter(node => !node.classList.contains('is-leaving')).map(node => ({
      kind: node.classList.contains('sheet-backdrop') ? 'sheet' : 'drawer',
      fullWidth: node.classList.contains('sheet-backdrop') ? win.innerWidth <= 480 : win.innerWidth <= 420,
      shade: win.getComputedStyle(node).getPropertyValue('--backdrop'),
    }))
    const colors = resolveSystemBars(root.getPropertyValue('--bg'), root.getPropertyValue('--surface'), layers)
    const duration = instant || !last || reduced.matches ? 0 : layers.length < previousCount ? 180 : 320
    previousCount = layers.length
    if (!colors || (last && last.top === colors.top && last.bottom === colors.bottom)) return
    try {
      win.EasyProShell.setSystemBars(colors.top, colors.bottom, duration)
      last = colors
    } catch (error) { /* 旧壳、桥接失效不阻止网页使用 */ }
  }
  const observer = new win.MutationObserver(records => {
    if (records.some(record => record.target === doc.documentElement ||
      (record.type === 'attributes' && record.target.matches?.(SELECTOR)) ||
      (record.type === 'childList' && record.target === doc.body &&
        [...record.addedNodes, ...record.removedNodes].some(node => node.matches?.(SELECTOR))))) update()
  })
  observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
  observer.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  const resize = () => update(true)
  win.addEventListener('resize', resize)
  reduced.addEventListener?.('change', resize)
  update(true)
  return () => {
    observer.disconnect()
    win.removeEventListener('resize', resize)
    reduced.removeEventListener?.('change', resize)
  }
}
