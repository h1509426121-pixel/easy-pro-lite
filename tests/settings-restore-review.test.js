import {privateBackupStatus} from '../src/components/PrivateBackupPanel.jsx'
import * as settings from '../src/pages/SettingsDrawer.jsx'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect,it} from 'vitest'
import {BackupComparison} from '../src/components/LocalFiles.jsx'
import {emptyDocument} from '../src/core/schema.js'
const show=(before,after)=>renderToStaticMarkup(h(BackupComparison,{before,after}))
it('keeps losses visible when profile and training totals are equal, never matches a nickname as an ID',()=>{
  const before={...emptyDocument(),profiles:[{id:'old',name:'同名'}],sets:[{profileId:'old'}]}
  const after={...emptyDocument(),profiles:[{id:'new',name:'同名'}],sets:[{profileId:'new'}]}
  const html=show(before,after)
  expect(html).toContain('1 组 → 无档案')
  expect(html).toContain('无档案 → 1 组')
})
it('counts archived and other plan entries separately from ordinary plans and labels the source being counted',()=>{
  const d=emptyDocument(), html=show({...d,plans:[{entryType:'planScheme',archived:true},{entryType:'dayPlan'}]},d)
  expect(html).toContain('归档计划')
  expect(html).toContain('其他计划记录')
  expect(html).toContain('本机 → 文件')
  expect(html).not.toContain('备份日期')
})
it('shows a per-person loss even if their profile still exists and another person gains the same count',()=>{
  const d={...emptyDocument(),profiles:[{id:'a',name:'甲'},{id:'b',name:'乙'}]}
  const html=show({...d,sets:[{profileId:'a'}]},{...d,sets:[{profileId:'b'}]})
  expect(html).toContain('1 组 → 0 组')
  expect(html).toContain('0 组 → 1 组')
})
it('labels an account cloud acknowledgement as local, never promotes pending/offline/error to success',()=>{
  const status=autoSyncStatus=>privateBackupStatus({autoSync:true,account:{},autoSyncStatus})
  expect(status('已同步')).toBe('本机已同步')
  for(const state of ['等待联网','未同步','等待同步','待核对'])expect(status(state)).toBe(state)
})
it('never promotes an outstanding write, unresolved conflict, or unverified legacy route to success',()=>{
  expect(typeof settings.legacySettingsPhase).toBe('function')
  const ok={status:'ok',message:'已同步：上传 0 条，下载 0 条'}
  expect(settings.legacySettingsPhase(ok,true,false,{'set:s':true})).toBe('pending')
  expect(settings.legacySettingsPhase({...ok,message:'部分记录存在冲突已保留本机原件，其余记录已同步'},true,false,{})).toBe('conflict')
  expect(settings.legacySettingsPhase(ok,true,true,{})).toBe('unverified')
  expect(settings.legacySettingsPhase(ok,false,false,{})).toBe('off')
  expect(settings.legacySettingsPhase(ok,true,false,{})).toBe('ok')
})
