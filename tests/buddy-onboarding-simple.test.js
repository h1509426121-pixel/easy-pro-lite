import {describe,it,expect,vi} from 'vitest'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import TrainingBuddies from '../src/components/TrainingBuddies.jsx'
import {shouldPollBuddy} from '../src/components/FormalBuddyHost.jsx'
const render=service=>renderToStaticMarkup(h(TrainingBuddies,{service:{enabled:true,account:null,...service}}))
describe('one-action safe onboarding',()=>{
 it('explicitly identifies stopping old sync before the user taps, not an invisible side effect',()=>{const fn=vi.fn();const html=render({blocked:true,onResolveLegacy:fn});expect(html).toContain('关闭旧共享同步并开启训练搭子');expect(html).toContain('只影响本机');expect(html).toContain('原有记录保留');expect(fn).not.toHaveBeenCalled()})
 it('unknown legacy config offers review instead of promising safe disconnect',()=>{const html=render({blocked:true,legacyUnknown:true,onResolveLegacy:vi.fn()});expect(html).toContain('查看旧同步设置');expect(html).not.toContain('关闭旧共享同步并开启训练搭子')})
 it('unavailable callback cannot masquerade as a working action',()=>{const html=render({blocked:true});expect(html).toContain('disabled=""')})
 it('unblocked onboarding remains a single existing-account entry, with no technical secrets',()=>{const html=render({blocked:false});expect(html).toContain('开启训练搭子');expect(html).not.toContain('密钥');expect(html).not.toContain('旧共享同步')})
})

it("foreground polling skips hidden or offline devices and resumes when visible",()=>{expect(shouldPollBuddy("hidden",true)).toBe(false);expect(shouldPollBuddy("visible",false)).toBe(false);expect(shouldPollBuddy("visible",true)).toBe(true)})
