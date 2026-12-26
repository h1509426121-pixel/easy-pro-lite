import { describe, expect, it } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import DataSheets from '../src/components/DataSheets.jsx'
import { StoreProvider } from '../src/state/StoreContext.jsx'
import { newDeviceDocument, makeSet } from '../src/core/schema.js'
import { saveDocument, saveDevice } from '../src/core/store.js'

const markup = (profileMode, mapMode, context) => {
  const document = newDeviceDocument()
  const profile = document.profiles[0]
  if (profileMode) profile.gymMode = profileMode
  const fields = { profileId:profile.id, movementId:'preset:machine-chest-press', movementName:'推胸机', mode:'total', weight:30, reps:8, ...context }
  document.sets = [makeSet({...fields,day:'2026-12-20'}), makeSet({...fields,day:'2026-12-21',weight:40})]
  const entries = new Map()
  const storage = {getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,String(v))}
  saveDocument(storage,document)
  if (mapMode) saveDevice(storage,{gymModeByProfile:{[profile.id]:mapMode}})
  return renderToStaticMarkup(h(StoreProvider,{storage},h(DataSheets,{layers:{isOpen:id=>id==='chart',close:()=>{}},chart:{set:document.sets[1]}})))
}
describe('训练历史对比口径与地图显示无关',()=>{
  it.each([['generic','generic'],['generic','mapped'],[undefined,'generic'],[undefined,'mapped']])('未知器械 %s/%s 只展示真实记录点，不连成趋势', (mode,map)=>{
    const html=markup(mode,map,{})
    expect(html).toContain('chart-dot is-unmarked')
    expect(html).not.toContain('class="chart-line"')
    expect(html).toContain('未区分机器')
  })
  it.each([['generic','mapped'],[undefined,'mapped']])('已标识器械 %s/%s 保留原趋势', (mode,map)=>{
    const html=markup(mode,map,{loadContext:'machine:同一台推胸机'})
    expect(html).toContain('class="chart-line"')
    expect(html).not.toContain('未区分机器')
  })
})
