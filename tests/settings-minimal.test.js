import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe,it,expect,vi } from 'vitest'
import { readFileSync } from 'node:fs'
import ExperiencePanel, { ExperiencePrivacy } from '../src/components/ExperiencePanel.jsx'
import PrivateBackupPanel from '../src/components/PrivateBackupPanel.jsx'
const feedback=sharing=>renderToStaticMarkup(h(ExperiencePanel,{sendFeedback:vi.fn(),readUsageSharing:()=>sharing,setUsageSharing:vi.fn()}))
describe('三个设置页精简',()=>{
 it('一栏文字输入、一个发送按钮、一个开关，无重复说明',()=>{
   const html=feedback(false)
   expect(html).toContain('placeholder="有什么想改的？"')
   expect(html).toContain('role="switch"')
   expect(html).toContain('aria-checked="false"')
   expect(feedback(true)).toContain('aria-checked="true"')
   expect(html).not.toContain('<details')
   expect(html).not.toMatch(/<details[^>]*\sopen(?:[=>\s])/)
   expect(html).not.toContain('功能建议')
   expect(html).not.toContain('0/1000')
   expect(html).not.toContain('仅发给维护者')
   expect(html).toContain('每周发送使用及报错统计')
   expect(renderToStaticMarkup(h(ExperiencePrivacy))).toContain('不含训练、昵称或身体数据')
 })
 it('关于页不会开启统计，备份文件入口使用普通语言',()=>{
   const source=readFileSync(new URL('../src/pages/SettingsDrawer.jsx',import.meta.url),'utf8')
   expect(source).not.toContain('<UsageNotice')
   expect(source).toContain('>导出备份文件<')
   expect(source).toContain('>从文件恢复<')
 })
 it('未打开云备份时只显示状态，不展示账号或技术说明',()=>{
   const html=renderToStaticMarkup(h(PrivateBackupPanel,{service:{backupV3Available:true}}))
   expect(html).toContain('aria-label="云备份"')
   expect(html).toContain('aria-expanded="false"')
   expect(html).toContain('未开启')
   expect(html).not.toContain('11位数字账号')
   expect(html).not.toContain('开启云备份')
   const on=renderToStaticMarkup(h(PrivateBackupPanel,{service:{backupV3Available:true,account:{},backupV3Enabled:true,backupV3Status:'已备份 · 01:20'}}))
   expect(on).toContain('已备份 · 01:20')
   expect(on).not.toContain('立即备份')
   const auto=renderToStaticMarkup(h(PrivateBackupPanel,{service:{autoSync:true,account:{accountName:'合成朋友'},autoSyncStatus:'待同步',onAutoSyncNow:vi.fn()}}))
   expect(auto).toContain('自动同步')
   expect(auto).toContain('待同步')
   expect(auto).not.toContain('开启自动备份')
   expect(auto).not.toContain('暂停自动备份')
   expect(auto).not.toContain('11位数字账号')
   expect(auto).not.toContain('已备份')
 })
})
