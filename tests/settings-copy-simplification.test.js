import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe,it,expect,vi } from 'vitest'
import * as files from '../src/components/LocalFiles.jsx'
import UpdateCard from '../src/components/UpdateCard.jsx'
import { RecoveryInstructions } from '../src/components/FreshOnboarding.jsx'
import { RecoveryRawActions } from '../src/components/RecoveryExport.jsx'
import { recoveryLabel } from '../src/components/AccountRecoveryPanel.jsx'
import SettingsDrawer from '../src/pages/SettingsDrawer.jsx'
import { StoreProvider } from '../src/state/StoreContext.jsx'
import { newDeviceDocument } from '../src/core/schema.js'
import { STORE_KEY } from '../src/core/store.js'
const empty = () => ({profiles:[],sets:[],sports:[],bodyStats:[],plans:[],movements:[],activities:[],correctionBackups:[]})
const render = (C,p) => renderToStaticMarkup(h(C,p))
describe('settings content simplification',()=>{
  it('backup comparison shows original and replacement counts together, including losses, but omits absent categories',()=>{
    expect(typeof files.BackupComparison).toBe('function')
    const before={...empty(),profiles:[{id:'a',name:'甲'}],sets:[{profileId:'a',day:'2026-12-29'}],bodyStats:[{profileId:'a',day:'2026-12-29'}]}
    const after={...empty(),profiles:[{id:'a',name:'甲'},{id:'b',name:'乙'}],sets:[{profileId:'a',day:'2026-12-29'},{profileId:'b',day:'2026-12-29'}]}
    const html=render(files.BackupComparison,{before,after})
    expect(html).toContain('1 位 → 2 位')
    expect(html).toContain('1 组 → 2 组')
    expect(html).toContain('1 条 → 0 条')
    expect(html).toContain('2026年12月29日')
    expect(html).toContain('甲');expect(html).toContain('乙')
    expect(html).not.toContain('其他运动');expect(html).not.toContain('自定义动作')
    expect(html).not.toContain('2026-12-29 至 2026-12-29')
  })
  it('OTA busy phases show one status and progress, no redundant disabled action',()=>{
    for(const state of ['checking','downloading','applying']){
      const shell={getUpdateStatus:()=>JSON.stringify({state}),checkForUpdates:vi.fn(),applyUpdate:vi.fn()}
      const html=render(UpdateCard,{shell})
      expect(html).toContain('role="progressbar"')
      expect(html).not.toContain('<button')
      expect(shell.checkForUpdates).not.toHaveBeenCalled()
      expect(shell.applyUpdate).not.toHaveBeenCalled()
    }
  })
  it('password reset keeps verified identity, expiry and credential warning with concise route',()=>{
    const html=render(RecoveryInstructions,{settingsAvailable:true})
    expect(html).toContain('申请重置码')
    expect(html).toContain('核实身份')
    expect(html).toContain('15 分钟')
    expect(html).toContain('不要在反馈中填写密码或重置码')
    expect(html).not.toContain('私下联系发给你')
  })
  it('recovery downloads have clearly distinguishable manual copy names',()=>{
    expect(render(RecoveryRawActions,{text:'a',label:'导出救援原件',rawLabel:'救援原件文本',copyLabel:'复制救援原件'})).toContain('复制救援原件')
    expect(render(RecoveryRawActions,{text:'b',label:'导出可恢复训练文件',rawLabel:'训练备份文本',copyLabel:'复制训练备份'})).toContain('复制训练备份')
  })
  it('conflict recovery retains measurement semantics when comparing restored records',()=>{
    expect(recoveryLabel('set',{value:{movementId:'preset:bench-press',movementName:'卧推',day:'2026-12-29',mode:'plates',weight:20,reps:8}})).toContain('20 kg/侧 × 8 次')
    expect(recoveryLabel('set',{value:{movementId:'preset:plank',movementName:'平板支撑',day:'2026-12-29',mode:'body',reps:30}})).toContain('自重 × 30 秒')
  })
  it('conflict recovery shows the stored lb and jin measurements without conversion',()=>{
    expect(recoveryLabel('set',{value:{movementName:'卧推',mode:'plates',weight:45,weightUnit:'lb',reps:8}})).toContain('45 lb/侧 × 8 次')
    expect(recoveryLabel('set',{value:{movementName:'弯举',mode:'dumbbell',weight:20,weightUnit:'jin',reps:8}})).toContain('20 斤/只 × 8 次')
    expect(recoveryLabel('set',{value:{movementName:'弯举',weight:20,weightUnit:'lb',reps:8}})).toContain('20 lb')
  })
  it('identical nickname and login name are not displayed twice, distinct identity retained',()=>{
    const doc=newDeviceDocument()
    doc.profiles[0].name='synthetic'
    const original=JSON.stringify(doc)
    const mem=new Map([[STORE_KEY,original]])
    const storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)}
    function settings(name){return renderToStaticMarkup(h(StoreProvider,{storage},h(SettingsDrawer,{onClose:()=>{},formalAccount:true,buddyService:{autoSync:true,account:{accountName:name}},simplifiedSharing:true})))}
    expect(settings('synthetic')).not.toContain('账号：synthetic')
    expect(settings('other')).toContain('账号：other')
    expect(mem.get(STORE_KEY)).toBe(original)
  })
})
