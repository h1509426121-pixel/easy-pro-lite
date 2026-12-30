import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import ExperiencePanel, { feedbackPayload, createFeedbackSubmitter, ExperiencePrivacy } from '../src/components/ExperiencePanel.jsx'
import FreshOnboarding from '../src/components/FreshOnboarding.jsx'
import UsageNotice, { usageNoticeCanBeSeen } from '../src/components/UsageNotice.jsx'

describe('反馈与体验改进', () => {
  const render = (sharing = false) => renderToStaticMarkup(h(ExperiencePanel, {
    sendFeedback: vi.fn(), readUsageSharing: () => sharing, setUsageSharing: vi.fn(),
  }))

  it('反馈字段极简、没有自动附带训练信息，且不在前台展示统计开关', () => {
    const html = render()
    expect(renderToStaticMarkup(h(ExperiencePrivacy))).toContain('反馈及每周统计仅给维护者，不附训练、昵称和身体数据')
    expect(html).toMatch(/maxlength="1000"/i)
    expect(renderToStaticMarkup(h(ExperiencePrivacy))).toContain('请勿填隐私')
    expect(html).not.toContain('role="switch"')
    expect(html).not.toContain('每周发送使用及报错统计')
    expect(html).not.toContain('type="file"')
    expect(html).toMatch(/<button[^>]+type="submit"[^>]+disabled/)
  })

  it('后台统计默认开启时前台反馈页依然不展示切换开关', () => {
    expect(render(true)).not.toContain('role="switch"')
    expect(render(true)).not.toContain('aria-checked="true"')
  })

  it('全屏欢迎页保留品牌、昵称、开始使用和直接恢复入口，分析说明延后', () => {
    const html = renderToStaticMarkup(h(FreshOnboarding, { onSubmit: vi.fn(), onRestore: vi.fn() }))
    expect(html).toContain('class="welcome-screen welcome-first"')
    expect(html).toContain('恢复已有记录')
    expect(html).toContain('Easy Pro')
    expect(html).toContain('怎么称呼你？')
    expect(html).toContain('aria-label="昵称"')
    expect(html).toContain('输入昵称')
    expect(html).toContain('开始使用')
    expect(html).not.toContain('应用体验统计')
    expect(html).not.toContain('默认每周向维护者')
    expect(html).not.toContain('恢复数据')
    expect(html).not.toContain('只需一个昵称')
    expect(html).not.toContain('同意发送')
    const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.welcome-screen\s*\{[^}]*--welcome-view-height/s)
    expect(css).toMatch(/\.welcome-brand\s*\{[^}]*var\(--fs-display\)/s)
  })

  it('提示完整且处于前台可见区域才算已显示，滚出视口或后台都不启用', () => {
    const rect = { top: 20, left: 12, right: 292, bottom: 110, width: 280, height: 90 }
    const node = { isConnected: true, getBoundingClientRect: () => rect }
    const doc = { visibilityState: 'visible', documentElement: { clientWidth: 320, clientHeight: 760 } }
    const win = { innerWidth: 320, innerHeight: 760, getComputedStyle: () => ({ visibility: 'visible', display: 'block', opacity: '1' }) }
    expect(usageNoticeCanBeSeen(node, doc, win, { isIntersecting: true, intersectionRatio: 1 })).toBe(true)
    expect(usageNoticeCanBeSeen(node, doc, win, { isIntersecting: true, intersectionRatio: 0.5 })).toBe(false)
    expect(usageNoticeCanBeSeen(node, { ...doc, visibilityState: 'hidden' }, win)).toBe(false)
    expect(usageNoticeCanBeSeen({ ...node, getBoundingClientRect: () => ({ ...rect, bottom: 800 }) }, doc, win)).toBe(false)
    expect(usageNoticeCanBeSeen(node, doc, { ...win, getComputedStyle: () => ({ visibility: 'hidden' }) })).toBe(false)
    expect(usageNoticeCanBeSeen({ ...node, closest: () => ({}) }, doc, win)).toBe(false)
    expect(renderToStaticMarkup(h(UsageNotice))).toContain('默认每周向维护者发送本设备的使用次数、耗时和报错汇总')
    expect(renderToStaticMarkup(h(ExperiencePrivacy))).toContain('人数少时可能被识别')
    expect(renderToStaticMarkup(h(ExperiencePrivacy))).toContain('已发不撤回')
  })

  it('反馈只携带允许的类别与修剪后的消息，空白、超长或错误类型拒绝', () => {
    expect(feedbackPayload({ category: 'issue', message: '  保存按钮卡住  ', profileId: 'secret' })).toEqual({ category: 'issue', message: '保存按钮卡住' })
    expect(feedbackPayload({ message: '建议' })).toEqual({ category: 'other', message: '建议' })
    expect(feedbackPayload({ category: 'training-weight', message: 'hello' })).toBeNull()
    expect(feedbackPayload({ message: '   ' })).toBeNull()
    expect(feedbackPayload({ message: 'x'.repeat(1001) })).toBeNull()
    expect(feedbackPayload({ message: { unexpected: true } })).toBeNull()
  })

  it('并发点击只发送一次；未确认发送时允许重试相同内容', async () => {
    let finish
    const send = vi.fn(() => new Promise(resolve => { finish = resolve }))
    const submit = createFeedbackSubmitter(send)
    const draft = { category: 'other', message: '按钮太小' }
    const first = submit(draft)
    expect(await submit(draft)).toBe('busy')
    expect(send).toHaveBeenCalledTimes(1)
    finish(false)
    expect(await first).toBe('failed')
    const retry = submit(draft)
    expect(send).toHaveBeenLastCalledWith(draft)
    finish(true)
    expect(await retry).toBe('sent')
  })

  it('传输异常不泄露后台信息且不锁死表单', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('server credentials')).mockResolvedValueOnce(true)
    const submit = createFeedbackSubmitter(send)
    const draft = { message: '需要调整' }
    expect(await submit(draft)).toBe('failed')
    expect(await submit(draft)).toBe('sent')
  })

  it('只从其他设置里的反馈入口进入，沿用抽屉的统一导航', () => {
    const source = readFileSync(new URL('../src/pages/SettingsDrawer.jsx', import.meta.url), 'utf8')
    expect(source.match(/row\('反馈建议'/g)).toHaveLength(1)
    expect(source).toMatch(/其他<\/h3>[\s\S]*row\('反馈建议'[\s\S]*row\('关于 Easy Pro'/)
    expect(source).toContain("view === 'feedback' &&")
  })
})
