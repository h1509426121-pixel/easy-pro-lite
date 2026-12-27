import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {it,expect,vi} from 'vitest'
import FreshOnboarding from '../src/components/FreshOnboarding.jsx'
import TrainingBuddies from '../src/components/TrainingBuddies.jsx'
import PrivateBackupPanel from '../src/components/PrivateBackupPanel.jsx'
it('approved trial login and signup use grouped fields, native labels, header navigation and no plan step markup',()=>{
 const props={trialSignup:true,onRegister:vi.fn(),onLogin:vi.fn(),onCancel:vi.fn()}
 const signup=renderToStaticMarkup(h(FreshOnboarding,props))
 expect(signup).toContain('trial-auth-fields');expect(signup).toContain('注册账号');expect(signup).toContain('暂时跳过');expect(signup).toContain('for="trial-auth-username"');expect(signup).toContain('for="trial-auth-password"')
 expect(signup).not.toContain('创建你的账号')
 const login=renderToStaticMarkup(h(FreshOnboarding,{...props,initialLogin:true}))
 expect(login).toContain('登录账号');expect(login).toContain('aria-label="关闭"');expect(login).toContain('本机记录保留，不与已有账号合并。')
 const old=renderToStaticMarkup(h(FreshOnboarding,{onRegister:props.onRegister,onLogin:props.onLogin}))
 expect(old).not.toContain('trial-auth-fields');expect(old).toContain('创建你的账号');expect(old).toContain('开始使用')
 expect(props.onRegister).not.toHaveBeenCalled();expect(props.onLogin).not.toHaveBeenCalled()
})
it('guest buddy and backup share a lightweight entry; legacy presentation unaffected',()=>{
 const service={enabled:true,usernameEnabled:true,onStartTrialRegistration:vi.fn(),backupV3Available:true}
 const buddy=renderToStaticMarkup(h(TrainingBuddies,{service,showHeading:false}))
 expect(buddy).toContain('添加搭子');expect(buddy).toContain('登录后可邀请朋友');expect(buddy).not.toContain('开启训练搭子');expect(buddy).not.toContain('name="password"')
 const backup=renderToStaticMarkup(h(PrivateBackupPanel,{service}));expect(backup).toContain('云备份');expect(backup).not.toContain('form')
 const legacy=renderToStaticMarkup(h(TrainingBuddies,{service:{enabled:true,usernameEnabled:true},showHeading:false}))
 expect(legacy).toContain('开启训练搭子');expect(service.onStartTrialRegistration).not.toHaveBeenCalled()
})
