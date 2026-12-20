import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import ChipGroup from '../src/components/ChipGroup.jsx'

it('展开的动作组和部位组允许从按钮或空隙起手纵向滚动，普通胶囊保持原手势', () => {
  const items = Array.from({length: 27}, (_, value) => ({value, label: String(value)}))
  for (const variant of ['actions','wrap']) {
    const html = scrollFirst => renderToStaticMarkup(createElement(ChipGroup, {
      label: '动作', items, value: 2, variant, scrollFirst, onPick: () => {},
    }))
    expect(html(true).match(/touch-action:pan-y/g)).toHaveLength(items.length + 1)
    expect(html(false)).not.toContain('touch-action:pan-y')
  }
})
