import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { readableScale } from '../src/pages/MapPage.jsx'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const legacyMapColors = 'canvas floor ink wall window mirror glass column red-fill red-line wood-line gold-line machine-fill machine-line detail-fill detail-line neutral-fill neutral-line green-line entry-line green-fill gold-fill red-accent soft-green pale-green muted-line muted-ink'.split(' ')
const legacySelectors = ['body-form-divider','btn-done','card-head-actions','compact-card','day-line1-right','field-value','segmented.is-compact','map-controls','picker-placeholder','set-equipment-label','sync-settings-advanced','sync-settings-arrow','sync-settings-confirm','sync-settings-form']
const css = read('src/styles.css')

describe('旧横版平面图与已退出界面的样式不再混入生产资源', () => {
  it('横版专用深色变量和未使用的通用变量不再定义', () => {
    for (const variable of [...legacyMapColors.map(name => '--map-' + name), '--scroll-thumb','--press','--step']) {
      expect(new RegExp(variable + '\\s*:').test(css), variable).toBe(false)
    }
  })

  it('仅退役没有运行界面消费的选择器，保留动态类名依赖', () => {
    for (const selector of legacySelectors) {
      expect(new RegExp('\\.' + selector.replace('.', '\\.') + '(?![\\w-])').test(css), selector).toBe(false)
    }
    for (const live of ['.sync-line.sync-idle','.sync-line.sync-ok','.sync-line.sync-syncing','.sync-line.sync-error','.chips--compact','.chips--segmented','.chips--tiles','.move-feedback.is-record','.portrait-map .station.is-selected','.day-count','.day-line2 .t-head']) {
      expect(css).toContain(live)
    }
    for (const token of ['--map-station','--map-station-line','--map-station-ink','--map-pick','--map-pick-ink']) {
      expect(css).toMatch(new RegExp('var\\(' + token + '\\)'))
    }
  })

  it('修订过的旧横版图仅保留为坐标回归夹具，与原始参考分开', () => {
    expect(existsSync(new URL('../src/assets/floorplan.svg', import.meta.url))).toBe(false)
    expect(read('tests/fixtures/legacy-horizontal-floorplan.svg')).toContain('id="eq-44"')
    expect(existsSync(new URL('../ref-assets/floorplan.svg', import.meta.url))).toBe(true)
    expect(read('src/pages/MapPage.jsx')).not.toContain('floorplan.svg')
  })

  it('实际竖版地图按 260 单位窗口定位放大，狭窄及横屏视口也保持边界', () => {
    expect(readableScale({ width: 360, height: 553 }, 0.923, 5.5)).toBeCloseTo(360 / 260, 3)
    expect(readableScale({ width: 100, height: 553 }, 0.4, 2.5)).toBe(0.4)
    expect(readableScale({ width: 360, height: 553 }, 0.923, 1)).toBe(1)
    expect(readableScale({ width: 840, height: 390 }, 0.9, 5.5)).toBeCloseTo(390 / 260, 3)
    expect(readableScale({ width: 1200, height: 1200 }, 2, 5.5)).toBe(3)
  })
})
