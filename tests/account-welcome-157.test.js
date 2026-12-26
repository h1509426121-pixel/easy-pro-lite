import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { it, expect, vi } from 'vitest'
import FreshOnboarding from '../src/components/FreshOnboarding.jsx'
import Chrome from '../src/components/Chrome.jsx'
import {StoreProvider} from '../src/state/StoreContext.jsx'
import {emptyDocument} from '../src/core/schema.js'
import {STORE_KEY} from '../src/core/store.js'

it('username welcome presents two credential fields and returning login instead of a nickname-only local path',()=>{
 const onRegister=vi.fn(),onLogin=vi.fn()
 const html=renderToStaticMarkup(h(FreshOnboarding,{onRegister,onLogin,onRestore:vi.fn()}))
 expect(html).toContain('aria-label="账号名"')
 expect(html).toContain('autoComplete="username"')
 expect(html).toContain('aria-label="密码"')
 expect(html).toContain('autoComplete="new-password"')
 expect(html).toContain('已有账号？登录')
 expect(html).toContain('联网后自动同步')
 expect(html).toContain('恢复已有记录')
 expect(html).not.toContain('aria-label="昵称"')
 expect(onRegister).not.toHaveBeenCalled()
 expect(onLogin).not.toHaveBeenCalled()
})
function renderChrome(profiles, props={}){
 const m=new Map([[STORE_KEY,JSON.stringify({...emptyDocument(),profiles})]])
 const storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}
 return renderToStaticMarkup(h(StoreProvider,{storage},h(Chrome,{tab:'training',onOpenSettings:vi.fn(),...props})))
}
it('verified account name is visible and independent of editable nickname even with a single profile',()=>{
 const html=renderChrome([{id:'mine',name:'小王'}],{accountName:'xiaowang',accountOwnerId:'mine'})
 expect(html).toContain('aria-label="我的账号：xiaowang"')
 expect(html).toContain('>xiaowang<')
})
it('no verified account does not add a new pill for a single guest; He/Yu one-tap still uses their current initial',()=>{
 expect(renderChrome([{id:'a',name:'和'}])).not.toContain('switch-pill')
 expect(renderChrome([{id:'a',name:'和'},{id:'b',name:'玉'}])).toContain('aria-label="切换训练人，当前：和"')
})
it('expired username session starts in login with a canonical nonsecret account name, blank password',()=>{
 const html=renderToStaticMarkup(h(FreshOnboarding,{onRegister:vi.fn(),onLogin:vi.fn(),initialLogin:true,defaultAccountName:'xiaowang'}))
 expect(html).toContain('登录账号')
 expect(html).not.toContain('创建你的账号')
 expect(html).toContain('autoComplete="current-password"')
 expect(html).toContain('name="username" value="xiaowang"')
 expect(html).toContain('name="password" value=""')
})
it('account sync warning reuses the existing shell banner only when nonempty',()=>{
 const html=renderChrome([{id:'mine',name:'小王'}],{accountName:'xiaowang',accountSyncWarning:'有训练记录尚未同步'})
 expect(html).toContain('有训练记录尚未同步')
 expect(html).toContain('class="banner" role="status"')
 expect(renderChrome([{id:'mine',name:'小王'}],{accountName:'xiaowang',accountSyncWarning:''})).not.toContain('class="banner"')
})
it('rare password recovery link appears only in the login mode when a real recovery callback is supplied',()=>{
 const handlers={onRegister:vi.fn(),onLogin:vi.fn(),onResetPassword:vi.fn()}
 const login=renderToStaticMarkup(h(FreshOnboarding,{...handlers,initialLogin:true,defaultAccountName:'xiaowang'}))
 expect(login).toContain('忘记密码？')
 expect(login).not.toContain('联系维护者获取重置码')
 const signup=renderToStaticMarkup(h(FreshOnboarding,handlers))
 expect(signup).not.toContain('忘记密码？')
 expect(renderToStaticMarkup(h(FreshOnboarding,{onLogin:vi.fn()}))).not.toContain('忘记密码？')
})
