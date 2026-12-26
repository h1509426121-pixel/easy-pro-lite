import { describe, expect, it } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import App from '../src/App.jsx'
import { StoreProvider } from '../src/state/StoreContext.jsx'
import { newDeviceDocument } from '../src/core/schema.js'
import { cloneTemplateDays } from '../src/data/planTemplates.js'
import { STORE_KEY } from '../src/core/store.js'
import { persistFreshProfile } from '../src/core/freshOnboarding.js'
import { SCREEN, TAB_SCREEN, SCREEN_TAB, trainingTabProgress, initialTrainingScreen, eligiblePlanSetup, showInitialPlanSetup } from '../src/core/navigation.js'
function memory(){
 const m=new Map()
 return{getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k),keys:()=>[...m.keys()]}
}
const render=(doc,props={})=>{
 const s=memory();s.setItem(STORE_KEY,JSON.stringify(doc))
 return renderToStaticMarkup(h(StoreProvider,{storage:s},h(App,props)))
}
const fresh=()=>{
 const s=memory()
 return persistFreshProfile(s,'新朋友',s.keys)
}
const panels=html=>[...html.matchAll(/<section class="panel" data-screen="(map|today|week|data)"/g)].map(m=>m[1])
const navLabels=html=>[...html.slice(html.indexOf('<nav class="tabs"'),html.indexOf('</nav>',html.indexOf('<nav class="tabs"'))).matchAll(/<\/svg>(地图|训练|数据)<\/button>/g)].map(x=>x[1])
describe('native physical swipe ordering and fresh-only plan entry',()=>{
 it('physical and bottom navigation align map-left/training-center/data-right; both training surfaces share tab',()=>{
  expect(SCREEN).toEqual({MAP:0,TODAY:1,WEEK:2,DATA:3})
  expect(TAB_SCREEN).toEqual({map:0,training:1,data:3})
  expect(SCREEN_TAB).toEqual(['map','training','training','data'])
  expect([0,1,1.5,2,3].map(trainingTabProgress)).toEqual([0,0,.5,1,1])
  const html=render(newDeviceDocument())
  expect(panels(html)).toEqual(['map','today','week','data'])
  expect(navLabels(html)).toEqual(['地图','训练','数据'])
  expect(html).toContain('--screen:1')
  expect(html).toMatch(/data-screen="today"[^>]*aria-hidden="false"/)
  expect(html).toMatch(/data-screen="map"[^>]*aria-hidden="true"/)
  expect(html).toMatch(/class="training-nav"[\s\S]*aria-selected="true"[^>]*>今日训练<\/button>/)
 })
 it('fresh profile owns a one-time explicit plan setup flag and no legacy user is inferred',()=>{
  const d=fresh(),p=d.profiles[0]
  expect(p.planSetupEligible).toBe(true)
  expect(eligiblePlanSetup(d,p)).toBe(true)
  expect(showInitialPlanSetup(d,p)).toBe(true)
  expect(initialTrainingScreen(d,p,'choose')).toBe(SCREEN.WEEK)
  expect(initialTrainingScreen(d,p,'skip')).toBe(SCREEN.TODAY)
  const html=render(d,{initialPlanIntent:'choose'})
  expect(html).toContain('--screen:2')
  expect(html).toMatch(/data-screen="week"[^>]*aria-hidden="false"/)
  const old=newDeviceDocument();old.profiles[0].gymMode='generic'
  old.plans[0]={...old.plans[0],source:'blank',days:cloneTemplateDays('blank')}
  expect(eligiblePlanSetup(old,old.profiles[0])).toBe(false)
  expect(initialTrainingScreen(old,old.profiles[0],'choose')).toBe(SCREEN.TODAY)
 })
 it('already configured or nonblank scheme never reclassifies an intentional rest day',()=>{
  const d=fresh(),p=d.profiles[0]
  d.plans[0].days[1]={moves:[{id:'preset:bench-press'}],isFreeDay:false}
  expect(eligiblePlanSetup(d,p)).toBe(false)
  expect(showInitialPlanSetup(d,p)).toBe(false)
  d.plans[0].days=cloneTemplateDays('blank')
  p.planSetupEligible=false
  expect(eligiblePlanSetup(d,p)).toBe(false)
  expect(showInitialPlanSetup(d,p)).toBe(false)
 })
 it('empty daily setup CTA disappears after a free training record while week setup remains available',()=>{
  const d=fresh(),p=d.profiles[0]
  d.sets.push({id:'s',profileId:p.id,day:'2026-12-26'})
  expect(eligiblePlanSetup(d,p)).toBe(true)
  expect(showInitialPlanSetup(d,p)).toBe(false)
 })
})
