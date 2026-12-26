import { describe, expect, it, vi, beforeEach } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import App from '../src/App.jsx'
import { StoreProvider } from '../src/state/StoreContext.jsx'
import { emptyDocument, importBackup } from '../src/core/schema.js'
import { saveDocument, STORE_KEY } from '../src/core/store.js'
import { resolveEquipmentForMove, defaultEquipmentForDay } from '../src/core/equipment.js'

const day='2026-12-26'
const row={id:'old-record',profileId:'restore-existing',weight:42,day}
const original={...emptyDocument(),profiles:[{id:'restore-existing',name:'曾经的我'}],sets:[row]}
function renderImported(gymMode) {
  const input=JSON.parse(JSON.stringify(original))
  if (gymMode==='generic') input.profiles[0].gymMode='generic'
  const document=importBackup(JSON.stringify(input))
  const data=new Map()
  const storage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,String(value)),removeItem:key=>data.delete(key)}
  saveDocument(storage,document)
  const html=renderToStaticMarkup(h(StoreProvider,{storage},h(App)))
  return {html,saved:JSON.parse(storage.getItem(STORE_KEY))}
}

describe('schema-1 incomplete restored set stays visible and read-only',()=>{
  beforeEach(()=>vi.setSystemTime(new Date(2026,11,26,12)))
  it('missing, null, whitespace and nonstring movements never resolve a map station',()=>{
    for (const id of [undefined,null,'','   ',42]) {
      const move={id}
      expect(resolveEquipmentForMove([row],{profileId:row.profileId,move})).toBe('')
      expect(defaultEquipmentForDay([row],{profileId:row.profileId,move,day,free:true})).toBe('')
    }
  })
  it.each(['mapped','generic'])('%s renders original incomplete row without offering a new or inferred movement',gymMode=>{
    const {html,saved}=renderImported(gymMode)
    expect(html).toContain('未识别动作')
    expect(html).toContain('42 kg')
    expect(html).not.toContain('未识别动作，记一组')
    expect(saved.sets).toEqual([row])
    expect(saved.profiles[0].id).toBe(row.profileId)
  })
})
