import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { newDeviceDocument } from '../src/core/schema.js'
import DataPage from '../src/pages/DataPage.jsx'
const env = vi.hoisted(()=>({growth:vi.fn(()=>[]), snapshot:null}))
vi.mock('../src/components/GrowthList.jsx',async orig=>({...await orig(),recentGrowth:env.growth}))
vi.mock('../src/state/StoreContext.jsx',()=>({useStore:()=>env.snapshot}))
describe('offscreen data view work',()=>{
 it('does not scan training history at initial launch; calculates when activated',()=>{
  const document=newDeviceDocument()
  env.snapshot={document,profile:document.profiles[0]}
  env.growth.mockClear()
  renderToStaticMarkup(h(DataPage,{active:false}))
  expect(env.growth).not.toHaveBeenCalled()
  const html=renderToStaticMarkup(h(DataPage,{active:true}))
  expect(env.growth).toHaveBeenCalledOnce()
  expect(html).toContain('累计训练')
 })
})
