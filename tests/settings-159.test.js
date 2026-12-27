import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe,it,expect,vi } from 'vitest'
import ExperiencePanel from '../src/components/ExperiencePanel.jsx'
import TrainingBuddies from '../src/components/TrainingBuddies.jsx'
describe('1.0.59 approved settings layout',()=>{
 it('feedback normal state is just entry, send button, truthful sending toggle',()=>{
   const html=renderToStaticMarkup(h(ExperiencePanel,{sendFeedback:vi.fn(),readUsageSharing:()=>true,setUsageSharing:vi.fn()}))
   expect(html).toContain('发送反馈')
   expect(html).toContain('每周发送使用及报错统计')
   expect(html).toContain('aria-checked="true"')
   expect(html).not.toContain('仅发给维护者')
   expect(html).not.toContain('<details')
   expect(html).not.toContain('隐私说明')
 })
 it('a legacy profile list is not authenticated account grants; it uses names and local/shared status',()=>{
   const service={enabled:true,blocked:true,account:null}
   const html=renderToStaticMarkup(h(TrainingBuddies,{service,legacyCompatibility:true,legacyProfiles:[{id:'p2',name:'玉'}]}))
   expect(html).toContain('玉')
   expect(html).toContain('共享中')
   expect(html).toContain('添加搭子')
   expect(html).not.toContain('本机切换照常')
   expect(html).not.toContain('互相帮记')
   const local=renderToStaticMarkup(h(TrainingBuddies,{service:{enabled:true,account:null},legacyCompatibility:true,legacyProfiles:[{id:'p2',name:'玉'}]}))
   expect(local).toContain('本机')
   expect(local).not.toContain('共享中')
 })
})
