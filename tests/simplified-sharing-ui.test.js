import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe,it,expect,vi } from 'vitest'
import SettingsDrawer from '../src/pages/SettingsDrawer.jsx'
import TrainingBuddies from '../src/components/TrainingBuddies.jsx'
import {StoreProvider} from '../src/state/StoreContext.jsx'
import {newDeviceDocument} from '../src/core/schema.js'
import {STORE_KEY} from '../src/core/store.js'
import {CLOUD_KEY} from '../src/core/cloudSync.js'
const service={enabled:true,keylessPair:true,onEnrollPair:vi.fn()}
function settings({connected=false,view='main',buddy=service,solo=false}={}){
 const doc=newDeviceDocument();if(!solo)doc.profiles.push({id:'synthetic-other',name:'合成乙'})
 const original=JSON.stringify(doc)
 const cloud=JSON.stringify({endpoint:'https://fixture.invalid',anonKey:'fixture',roomKey:connected?'existing-synthetic-room':'',cursor:0,stamps:{}})
 const map=new Map([[STORE_KEY,original],[CLOUD_KEY,cloud]])
 const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)}
 const html=renderToStaticMarkup(h(StoreProvider,{storage},h(SettingsDrawer,{onClose:()=>{},buddyService:buddy,simplifiedSharing:true,initialSettingsView:view})))
 expect(map.get(STORE_KEY)).toBe(original);expect(map.get(CLOUD_KEY)).toBe(cloud)
 return html
}
describe('simplified official sharing UI',()=>{
 it('has only the familiar settings roots for a disconnected or connected historical pair',()=>{
  for(const connected of [false,true]){
   const html=settings({connected})
   for(const item of ['当前训练人','外观','账号与备份','反馈建议','关于 Easy Pro'])expect(html).toContain(item)
   for(const item of ['训练搭子','数据与同步','添加搭子','复制恢复码','立即同步'])expect(html).not.toContain(item)
  }
 })
 it('uses 搭子同步, removes 关闭同步, and tucks pair recovery inside collapsed options unless already protected',()=>{
  const protectedHtml=settings({view:'backup',connected:true,buddy:{...service,protectedPair:true}})
  expect(protectedHtml).toContain('搭子同步')
  expect(protectedHtml).not.toContain('双人同步')
  for(const label of ['关闭同步','恢复搭子同步','恢复双人同步','更多连接选项','复制恢复码','恢复原同步','添加搭子','立即同步'])expect(protectedHtml).not.toContain(label)
  expect(protectedHtml).toContain('导出备份文件');expect(protectedHtml).toContain('从文件恢复')

  for(const connected of [false,true]){
   const html=settings({view:'backup',connected})
   expect(html).toContain('搭子同步')
   expect(html).not.toContain('关闭同步')
   expect(html).toContain('<details')
   expect(html).toContain('更多连接选项')
   expect(html).toContain('恢复搭子同步')
   expect(html.indexOf('从文件恢复')).toBeLessThan(html.indexOf('更多连接选项'))
   expect(html).toContain('导出备份文件');expect(html).toContain('从文件恢复')
   for(const label of ['双人同步','复制恢复码','恢复原同步','添加搭子','立即同步'])expect(html).not.toContain(label)
  }
 })
 it('ordinary single-person archives do not display a pair recovery control',()=>{
  const html=settings({view:'backup',solo:true,buddy:{enabled:true,onLogin:vi.fn()}})
  expect(html).toContain('登录账号');expect(html).not.toContain('恢复搭子同步');expect(html).not.toContain('恢复双人同步')
 })
 it('prior remote collaboration can be revoked but new invitations and permission upgrades are absent',()=>{
  const html=renderToStaticMarkup(h(TrainingBuddies,{maintenanceOnly:true,service:{enabled:true,account:{userId:'a'},partners:[{id:'b',name:'已授权者',allow:true,allowForMe:false}],links:[{id:'l',incoming:true,otherName:'待确认者',mutual:true}],onCloseBuddy:vi.fn(),onRespond:vi.fn(),onInvite:vi.fn()}}))
  expect(html).toContain('已授权者');expect(html).toContain('关闭搭子');expect(html).toContain('拒绝')
  for(const label of ['添加训练搭子','邀请互相帮记','确认互相帮记','发送邀请','仅你可帮对方记'])expect(html).not.toContain(label)
 })
})
