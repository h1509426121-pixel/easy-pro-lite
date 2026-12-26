import { it,expect,vi } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import FreshOnboarding, { TrainingModeChoice } from '../src/components/FreshOnboarding.jsx'
import { templateList, TEMPLATES } from '../src/data/planTemplates.js'
it('恢复已有记录从本机用户首屏可直接进入，训练方式不重复塞入口',()=>{
 const html=renderToStaticMarkup(h(FreshOnboarding,{onSubmit:vi.fn(),onRestore:vi.fn()}))
 expect(html).toContain('恢复已有记录')
 expect(html).toContain('aria-label="昵称"')
 expect(renderToStaticMarkup(h(TrainingModeChoice,{onBack:vi.fn(),onChoose:vi.fn(),onSkip:vi.fn()}))).not.toContain('恢复已有记录')
})
it('通用四日与自定义计划两条说明简短自然，旧场馆模板描述保持原样',()=>{
 expect(templateList('generic').map(t=>t.description)).toEqual(['每周练 4 天，上下肢交替','自己选训练日和动作'])
 expect(templateList('mapped').at(-1).description).toBe(TEMPLATES.blank.description)
 expect(TEMPLATES.blank.description).toBe('自由安排：未预设固定课表，按需自由添加每日动作。')
})
import * as WeekPlan from '../src/pages/WeekPlanView.jsx'
it('首次计划成功的提示只对当前档案、仍在周计划、具备真实今日训练入口时展示',()=>{
 expect(typeof WeekPlan.FirstPlanNext).toBe('function')
 const base={profileId:'new-account',completedFor:'new-account',active:true,onGoToday:vi.fn()}
 expect(renderToStaticMarkup(h(WeekPlan.FirstPlanNext,base))).toContain('去今日训练')
 for(const patch of [{completedFor:null},{profileId:'different'},{active:false},{onGoToday:undefined}]){
  expect(renderToStaticMarkup(h(WeekPlan.FirstPlanNext,{...base,...patch}))).toBe('')
 }
})
