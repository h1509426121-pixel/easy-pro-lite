import { describe, expect, it, vi } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { StoreProvider } from '../src/state/StoreContext.jsx'
import { newDeviceDocument } from '../src/core/schema.js'
import { saveDocument, saveDevice } from '../src/core/store.js'
import MapPage from '../src/pages/MapPage.jsx'
import ExperiencePanel, { ExperiencePrivacy } from '../src/components/ExperiencePanel.jsx'
import PrivateBackupPanel from '../src/components/PrivateBackupPanel.jsx'

const noop = () => {}
const layers = { open:noop, close:noop, isOpen:()=>false }
function renderMap(generic, props = {}) {
  const doc=newDeviceDocument()
  if(generic)doc.profiles[0].gymMode='generic'
  const data=new Map()
  const storage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,String(value)),removeItem:key=>data.delete(key)}
  saveDocument(storage,doc);saveDevice(storage,{})
  return renderToStaticMarkup(h(StoreProvider,{storage},h(MapPage,{layers,onReturnToTraining:noop,onStartSet:noop,onUseAsReplacement:noop,...props})))
}
describe('地图与设置精修',()=>{
 it('通用训练在确认地图之前看到真实布局预览，并可返回训练，不加载交互地图或假场馆',()=>{
   const html=renderMap(true)
   expect(html).toContain('class="map-layout-preview"')
   expect(html).toContain('实际场馆布局')
   expect(html).toContain('返回训练')
   expect(html).toContain('启用这份地图')
   expect(html.indexOf('返回训练')).toBeLessThan(html.indexOf('启用这份地图'))
   expect(html).not.toContain('data-eq=')
   expect(html).not.toContain('class="map-viewport"')
 })
 it('已有场馆地图保留 45 个真实站点，窄总览视觉归纳不改位置、搜索、定位或右上切人',()=>{
   const html=renderMap(false)
   expect(html.match(/data-eq="/g)).toHaveLength(45)
   expect(html).toContain('data-eq="eq-15"')
   expect(html).toContain('aria-label="搜索器械"')
   expect(html).toContain('class="map-station-label"')
   expect(html).toContain('is-small-label')
   expect(html).toContain('哑铃区')
   expect(html).not.toContain('map-layout-preview')
   expect(html).not.toContain('关闭这份地图')
 })
 it('备份文件入口和确认说明使用普通语言，保留格式处理与覆盖警告',()=>{
   const source=readFileSync(new URL('../src/pages/SettingsDrawer.jsx',import.meta.url),'utf8')
   expect(source).toContain('>导出备份文件<')
   expect(source).toContain('>从文件恢复<')
   expect(source).toContain('accept="application/json,.json"')
   expect(source).toContain('替换本机全部数据')
   expect(source).toContain('关闭云同步')
   expect(source).toContain('确认替换本机数据')
   expect(source).not.toContain('<UsageNotice')
 })
 it('反馈页面不展示统计开关，自动同步不新增开关或重复账号表单',()=>{
   const feedback=renderToStaticMarkup(h(ExperiencePanel,{sendFeedback:vi.fn()}))
   expect(feedback).not.toContain('role="switch"')
   expect(feedback).not.toContain('每周发送使用及报错统计')
   expect(renderToStaticMarkup(h(ExperiencePrivacy))).toContain('不附训练、昵称和身体数据')
   const account=renderToStaticMarkup(h(PrivateBackupPanel,{service:{autoSync:true,account:{accountName:'合成'},autoSyncStatus:'等待联网'}}))
   expect(account).toContain('自动同步')
   expect(account).toContain('等待联网')
   expect(account).not.toContain('开启自动备份')
   expect(account).not.toContain('确认替换本机数据')
   const failed=renderToStaticMarkup(h(PrivateBackupPanel,{service:{autoSync:true,account:{accountName:'合成'},autoSyncStatus:'未同步'}}))
   expect(failed).toContain('is-error')
   expect(failed).toContain('未同步')
 })
})
