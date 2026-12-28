import {expect,it} from 'vitest'
import {syncErrorText} from '../src/components/syncText.js'
it('shortens the specific network interruption without hiding other sync failures',()=>{
  expect(syncErrorText('云同步网络中断，本机记录仍在，请检查网络后重试')).toBe('网络异常，本机记录仍在。')
  expect(syncErrorText('同步授权失败')).toBe('同步授权失败')
})
