import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {describe,it,expect} from 'vitest'
import BuddyCodeInvite from '../src/components/BuddyCodeInvite.jsx'
import MapErrorBoundary from '../src/components/MapErrorBoundary.jsx'
import RecordingTargetSelector from '../src/components/RecordingTargetSelector.jsx'

describe('全局低频界面精简，保留安全含义',()=>{
 it('邀请码说明缩短，仍明确一次性、同意、共享边界',()=>{
  const html=renderToStaticMarkup(h(BuddyCodeInvite,{service:{stage2Cap:true}}))
  expect(html).toContain('邀请码仅用一次。双方同意后可代记，查看当天已同步计划和相关历史重量。')
  expect(html).toContain('不共享完整训练历史或身体数据。')
 })
 it('地图异常有未保存草稿时只提示应做的事，不出现重载按钮',()=>{
  const component=new MapErrorBoundary({hasDraft:true})
  component.state={failed:true}
  const html=renderToStaticMarkup(component.render())
  expect(html).toContain('本组未保存，请先返回训练保存。')
  expect(html).not.toContain('重新载入应用')
 })
 it('地图异常无草稿时保留恢复入口和训练可用事实',()=>{
  const component=new MapErrorBoundary({hasDraft:false})
  component.state={failed:true}
  const html=renderToStaticMarkup(component.render())
  expect(html).toContain('训练和数据照常使用。联网后可重试地图。')
  expect(html).toContain('重新载入应用')
 })
 it('代记选择保留对象与账号边界',()=>{
  const html=renderToStaticMarkup(h(RecordingTargetSelector,{targets:[{id:'a',label:'何',own:true},{id:'b',label:'玉'}],currentId:'a',open:true}))
  expect(html).toContain('只切换记录对象，登录账号不变。')
  expect(html).toContain('本人')
  expect(html).toContain('已授权代记')
  expect(html).toContain('aria-current="true"')
  const self=renderToStaticMarkup(h(RecordingTargetSelector,{targets:[{id:'a',label:'自己',own:true},{id:'b',label:'玉'}],currentId:'a',open:true}))
  expect(self).toContain('>自己<')
  expect(self).not.toContain('>本人<')
  expect(self).toContain('已授权代记')
  expect(self).toContain('aria-current="true"')
 })
})
