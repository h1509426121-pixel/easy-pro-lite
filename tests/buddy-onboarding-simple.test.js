import {describe,it,expect,vi} from 'vitest'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import TrainingBuddies from '../src/components/TrainingBuddies.jsx'
import {shouldPollBuddy} from '../src/components/FormalBuddyHost.jsx'
const render=service=>renderToStaticMarkup(h(TrainingBuddies,{service:{enabled:true,account:null,...service}}))
describe('one-action safe onboarding',()=>{
 it('preserves existing collaboration; never offers to stop sharing as an invitation step',()=>{const fn=vi.fn();const html=render({blocked:true,onResolveLegacy:fn});expect(html).toContain('暂不能添加新搭子');expect(html).toContain('现有训练和共享不受影响');expect(html).not.toContain('改用个人账号');expect(html).not.toContain('关闭共享同步');expect(fn).not.toHaveBeenCalled()})
 it('unknown legacy config offers review instead of promising safe disconnect',()=>{const html=render({blocked:true,legacyUnknown:true,onResolveLegacy:vi.fn()});expect(html).toContain('核对同步');expect(html).not.toContain('改用个人账号')})
 it('unavailable invitations do not offer an unusable login or account-switch button',()=>{const html=render({blocked:true});expect(html).not.toContain('登录');expect(html).toContain('暂不能添加新搭子')})
 it('unblocked onboarding remains a single existing-account entry, with no technical secrets',()=>{const html=render({blocked:false});expect(html).toContain('添加搭子');expect(html).not.toContain('密钥');expect(html).not.toContain('旧共享同步')})
})

it("foreground polling skips hidden or offline devices and resumes when visible",()=>{expect(shouldPollBuddy("hidden",true)).toBe(false);expect(shouldPollBuddy("visible",false)).toBe(false);expect(shouldPollBuddy("visible",true)).toBe(true)})
