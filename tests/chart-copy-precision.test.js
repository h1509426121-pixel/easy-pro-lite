import {it,expect} from 'vitest'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import LineChart from '../src/components/LineChart.jsx'

it('preserves the recorded third decimal in axis/last labels',()=>{
  const markup=renderToStaticMarkup(h(LineChart,{points:[{label:'1月1日',value:102.875},{label:'1月2日',value:100.125}],unit:' kg'}))
  expect(markup).toContain('102.875')
  expect(markup).toContain('100.125 kg')
})
it('does not repeat latest body value when a trend has one point',()=>{
  const markup=renderToStaticMarkup(h(LineChart,{points:[{label:'1月1日',value:72.5}],unit:' kg',markLast:false}))
  expect(markup).not.toContain('chart-value')
  expect(markup).toContain('72.5')
})
