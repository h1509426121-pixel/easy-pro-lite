import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect,it} from 'vitest'
import Chrome from '../src/components/Chrome.jsx'
import App from '../src/App.jsx'
import {StoreProvider} from '../src/state/StoreContext.jsx'
import {emptyDocument} from '../src/core/schema.js'
import {STORE_KEY} from '../src/core/store.js'

function render(View,{active=true,recovered=true}={}){
  const doc={...emptyDocument(),profiles:active?[{id:'safe',name:'测试'}]:[],
    correctionBackups: recovered?[{entryType:'syncOrphanRecovery',kind:'set',itemId:'late',profileId:'deleted',version:'2026-01-01T00:00:03Z',ownerDeletedAt:'2026-01-01T00:00:02Z',record:{id:'late'}}]:[]}
  const m=new Map([[STORE_KEY,JSON.stringify(doc)]])
  const storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}
  return renderToStaticMarkup(h(StoreProvider,{storage},h(View,{tab:'training'})))
}
it('normal training shell tells the person how to export isolated raw record without exposing record contents',()=>{
  const html=render(Chrome)
  expect(html).toContain('有 1 条同步冲突原件已保留')
  expect(html).toContain('设置 → 备份与恢复 → 导出全量备份')
  expect(render(Chrome,{recovered:false})).not.toContain('同步冲突原件')
})
it('empty owner state offers export and explicit isolation notice without creating new profile',()=>{
  const html=render(App,{active:false})
  expect(html).toContain('有 1 条同步冲突原件已保留')
  expect(html).toContain('导出当前可读数据')
  expect(html).toContain('没有可用的训练人')
})
