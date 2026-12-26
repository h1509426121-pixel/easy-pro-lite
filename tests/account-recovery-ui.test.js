import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {describe,it,expect,vi} from 'vitest'
import AccountRecoveryPanel,{recoveryLabel} from '../src/components/AccountRecoveryPanel.jsx'
describe('rare account recovery',()=>{
 it('normal recovery menu is compact, no fetch or conflict entry unless needed',()=>{
  const load=vi.fn(),conflict=vi.fn()
  const markup=renderToStaticMarkup(h(AccountRecoveryPanel,{service:{onListRecoverable:load,onListConflicts:conflict,autoSyncStatus:'已同步'}}))
  expect(markup).toContain('恢复删除的记录');expect(markup).not.toContain('核对记录');expect(load).not.toHaveBeenCalled();expect(conflict).not.toHaveBeenCalled()
  expect(renderToStaticMarkup(h(AccountRecoveryPanel,{service:{onListConflicts:conflict,autoSyncStatus:'待核对'}}))).toContain('核对记录')
 })
 it('labels meaningful record data, not owner identifiers',()=>{
  expect(recoveryLabel('set',{value:{id:'secret-id',day:'2026-12-26',movementName:'卧推',weight:20,reps:8}})).toBe('2026-12-26 · 卧推 · 20 kg · 8 次')
  expect(recoveryLabel('set',{deleted:true})).toBe('训练记录 · 已删除')
 })
})
