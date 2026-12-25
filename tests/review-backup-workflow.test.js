import { expect, it } from 'vitest'
import { emptyDocument, exportBackup, parseBackup } from '../src/core/schema.js'
import { openSession, replaceDocument } from '../src/state/session.js'
import { BACKUP_KEY, CORRUPT_KEY, STORE_KEY } from '../src/core/store.js'

const good = { ...emptyDocument(), profiles: [{ id: 'p', name: '样本' }], sets: [{ id: 's', profileId: 'p', weight: null }] }
function memory(entries) {
  const cells = new Map(entries)
  return { getItem: k => cells.get(k) ?? null, setItem: (k,v) => cells.set(k,v), removeItem: k => cells.delete(k) }
}
it.each([{id:'p',name:null},{id:'p',name:12},{id:'p'}, {id:'',name:'样本'}])('无法供 UI 使用的训练人 %j 不可整体导入；主档和独立快照均不变', p => {
  const raw = exportBackup(good), backup = exportBackup(emptyDocument())
  const s = memory([[STORE_KEY, raw], [BACKUP_KEY, backup]])
  const incoming = JSON.stringify({...good, profiles:[p]})
  expect(() => parseBackup(incoming)).toThrow(/训练人/)
  expect(() => replaceDocument(s, incoming)).toThrow(/训练人/)
  expect(s.getItem(STORE_KEY)).toBe(raw)
  expect(s.getItem(BACKUP_KEY)).toBe(backup)
})
it('主档含直接导致 UI 抛错的训练人字段；保留原文并恢复健康快照', () => {
  const bad = JSON.stringify({...good, profiles:[{id:'p',name:12}]})
  const s = memory([[STORE_KEY, bad],[BACKUP_KEY, JSON.stringify(good)]])
  const result = openSession(s)
  expect(result.document).toEqual(good)
  expect(s.getItem(CORRUPT_KEY)).toBe(bad)
})
it('旧版缺少新集合时仍可导入、导出再恢复；旧档名和未知记录字段不变', () => {
  const old = { profiles:[{id:'legacy',name:'合成档案', future:true}], sets:[{id:'a',profileId:'legacy',weight:null,extra:[3]}] }
  const s = memory([])
  const a = replaceDocument(s, JSON.stringify(old))
  const b = replaceDocument(s, exportBackup(a))
  expect(b.profiles).toEqual(old.profiles)
  expect(b.sets).toEqual(old.sets)
  expect(b.plans).toHaveLength(1)
})

import { createBackupSelection } from '../src/core/backupSelection.js'
function reader() {
  let preview=null, error=''
  const selection=createBackupSelection(p=>{preview=p},e=>{error=e})
  return {selection, peek:()=>preview, error:()=>error}
}
function file(name) {
  let resolve, reject
  const p = new Promise((ok,no)=>{resolve=ok; reject=no})
  return { file:{name,text:()=>p},resolve,reject }
}
it('后选文件一开始读取即撤销旧确认；迟到的内容不能覆盖最新文件', async () => {
  const {selection,peek}=reader()
  await selection.read({name:'old.json',text:async()=>exportBackup(good)})
  const old=peek()
  expect(selection.isCurrent(old)).toBe(true)
  const a=file('slow.json'), b=file('latest.json')
  const p=selection.read(a.file)
  expect(peek()).toBeNull()
  expect(selection.isCurrent(old)).toBe(false)
  const q=selection.read(b.file)
  b.resolve(exportBackup(good)); await q
  const chosen=peek()
  expect(chosen.name).toBe('latest.json')
  a.resolve(exportBackup(emptyDocument())); await p
  expect(peek()).toBe(chosen)
  expect(selection.isCurrent(chosen)).toBe(true)
  selection.clear()
  expect(selection.isCurrent(chosen)).toBe(false)
})
it('退出后到达的失败不恢复旧提示；坏文件不可确认', async () => {
  const {selection,peek,error}=reader()
  const a=file('old.json'),p=selection.read(a.file)
  selection.clear(); a.reject(Error('old error'));await p
  expect(error()).toBe('')
  await selection.read({name:'bad.json',text:async()=>'[]'})
  expect(peek()).toBeNull()
  expect(error()).toContain('格式')
  expect(selection.isCurrent(null)).toBe(false)
})
