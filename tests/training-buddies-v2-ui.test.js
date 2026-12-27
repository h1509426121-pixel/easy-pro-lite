import { describe,it,expect,vi } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import TrainingBuddies,{buddyRows} from '../src/components/TrainingBuddies.jsx'
const mutual={id:'a',name:'乙',allow:true,allowForMe:true}
const single={id:'b',name:'旧搭子',allow:false,allowForMe:true}
const render=(overrides={})=>renderToStaticMarkup(h(TrainingBuddies,{service:{enabled:true,account:{displayName:'甲'},links:[],partners:[mutual],...overrides}}))
describe('重新设计的训练搭子入口',()=>{
 it('生产候选开关关闭时没有入口',()=>expect(render({enabled:false})).toBe(''))
 it('默认未登录不显示其他人，明确单一入口',()=>{const html=render({account:null});expect(html).toContain('添加搭子');expect(html).not.toContain('乙');expect(html).not.toContain('二维码')})
 it('mutual state has direct help-record and end relationship, no exposed technical control',()=>{const html=render();expect(html).toContain('乙');expect(html).toContain('帮记');expect(html).toContain('关闭搭子');expect(html).not.toContain('邀请码');expect(html).not.toContain('密钥')})
 it('single grant never masquerades as mutual or gives writing rights',()=>{const html=render({partners:[single]});expect(html).toContain('仅对方可帮你记');expect(html).not.toContain('>帮记</button>');expect(buddyRows([{...single,allow:false,allowForMe:false}])).toEqual([])})
 it('blocked legacy scope hides all account information without inducing disconnection',()=>{const html=render({blocked:true,onResolveLegacy:vi.fn(),onOpenLegacySync:vi.fn()});expect(html).toContain('暂不能添加新搭子');expect(html).toContain('现有训练和共享不受影响');expect(html).toContain('查看同步设置');expect(html).not.toContain('会关闭现有共享同步');expect(html).not.toContain('改用个人账号');expect(html).not.toContain('乙');expect(html).not.toContain('>帮记</button>')})
 it('incoming request explains bilateral permission only for new mutual contract',()=>{const html=render({links:[{id:'r',incoming:true,otherName:'小陈',mutual:true},{id:'s',incoming:true,otherName:'旧请求',mutual:false}]});expect(html).toContain('确认互相帮记');expect(html).toContain('旧单向邀请');expect(html).toContain('拒绝')})
})
