import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {describe,it,expect} from 'vitest'
import {ExperiencePrivacy} from '../src/components/ExperiencePanel.jsx'
import {readFileSync} from 'node:fs'
describe('real-phone UI fixes',()=>{
 it('data use stays truthful and short instead of three paragraphs of developer prose',()=>{
  const html=renderToStaticMarkup(h(ExperiencePrivacy))
  const visible=html.replace(/<[^>]+>/g,'')
  expect(Array.from(visible).length).toBeLessThanOrEqual(100)
  expect(visible).toContain('使用次数、耗时和报错')
  expect(visible).toContain('不含训练、昵称或身体数据')
  expect(visible).toContain('人数少时可能被识别')
  expect(visible).toContain('已发不撤回')
 })
 it('file restore shows a rounded inset focus indicator only for keyboard modality',()=>{
  const css=readFileSync(new URL('../src/ux-settings.css',import.meta.url),'utf8')
  expect(css).not.toMatch(/\.file-btn:focus-within\s*\{/)
  expect(css).toContain('.file-btn:not([data-pointer-focus="true"]):has(input:focus-visible)::after')
  expect(css).toContain('border-radius: var(--radius-btn)')
 })
})
