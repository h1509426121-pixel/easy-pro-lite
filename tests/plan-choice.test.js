import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import * as Onboarding from '../src/components/FreshOnboarding.jsx'
describe('精简训练选择', () => {
  it('使用与欢迎页相同品牌、标题和两个直接选择；仅顶栏提供返回恢复', () => {
    expect(typeof Onboarding.TrainingModeChoice).toBe('function')
    const html=renderToStaticMarkup(h(Onboarding.TrainingModeChoice,{onBack:vi.fn(),onRestore:vi.fn(),onChoose:vi.fn(),onSkip:vi.fn()}))
    expect(html).toContain('welcome-screen')
    expect(html).toContain('welcome-brand')
    expect(html).toContain('如何开始训练？')
    expect(html).toContain('aria-label="建立训练计划"')
    expect(html).toContain('aria-label="自由训练"')
    expect(html).toContain('恢复已有记录')
    expect(html).toContain('aria-label="返回修改昵称"')
    expect(html).not.toContain('体验统计')
    expect(html).not.toContain('暂时跳过')
  })
  it('建档流程不初始化体验统计，设置中实际显示说明后才可开始', () => {
    const source=readFileSync(new URL('../src/components/FreshOnboarding.jsx',import.meta.url),'utf8')
    expect(source).not.toContain('markUsageNoticeShown')
    expect(source).not.toContain('<UsageNotice')
  })
})
