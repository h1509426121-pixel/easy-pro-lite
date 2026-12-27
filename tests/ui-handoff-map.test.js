import { describe, expect, it } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { StoreProvider } from '../src/state/StoreContext.jsx'
import { newDeviceDocument } from '../src/core/schema.js'
import { saveDocument, saveDevice } from '../src/core/store.js'
import MapPage from '../src/pages/MapPage.jsx'

const noop = () => {}
const text = path => readFileSync(new URL(path, import.meta.url), 'utf8')

function mappedMarkup() {
  const data = new Map()
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) }
  saveDocument(storage, newDeviceDocument())
  saveDevice(storage, {})
  return renderToStaticMarkup(h(StoreProvider, { storage },
    h(MapPage, { layers: {open: noop, close: noop, isOpen: () => false}, onStartSet: noop, onUseAsReplacement: noop })))
}

describe('地图最终交接的展示微调', () => {
  it('使用应用现有的 20px 装饰性搜索图标，并保留搜索名称、提示和真实地图站点', () => {
    const html = mappedMarkup()
    expect(html).toMatch(/class="icon map-search-icon" width="20" height="20"[^>]*aria-hidden="true"[^>]*focusable="false"/)
    expect(html).toContain('aria-label="搜索器械"')
    expect(html).toContain('placeholder="搜器械或动作"')
    expect(html.match(/data-eq="/g)).toHaveLength(45)
    expect(html.match(/class="map-station-label"/g)).not.toHaveLength(0)
  })

  it('输入框、轻量分段和普通描边由单独地图样式限定，保留原选中/分类状态', () => {
    expect(text('../src/pages/MapPage.jsx')).toContain("import '../ux-map-handoff.css'")
    const css = text('../src/ux-map-handoff.css')
    expect(css).toMatch(/\.map-page \.map-search-row \.map-search-icon\s*\{[^}]*left:\s*12px;[^}]*pointer-events:\s*none;/s)
    expect(css).toMatch(/\.map-page \.map-search-row \.search-box > \.input\s*\{[^}]*padding-left:\s*40px;[^}]*background:\s*var\(--surface\)/s)
    expect(text('../src/styles.css')).toMatch(/:is\(\.chips--parts,[^)]*\)\s*\{[^}]*--choice-groove:\s*var\(--surface-2\);[^}]*--choice-ceramic:\s*var\(--track-on\);[^}]*--choice-shadow:\s*var\(--shadow-seg\);[^}]*\}/s)
    expect(css).toMatch(/\.map-tools > \.chips--parts > \.chip\s*\{[^}]*font-size:\s*var\(--fs-sub\);/s)
    expect(css).toMatch(/\.map-page \.portrait-map \.station:not\(\.is-selected\) rect\s*\{[^}]*stroke-width:\s*0\.7;/s)
    expect(css).not.toMatch(/\.is-dim|\.is-filtered-match/)
  })
})
