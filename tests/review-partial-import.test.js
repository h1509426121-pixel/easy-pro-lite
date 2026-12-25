import { expect, it } from 'vitest'
import { BACKUP_KEY, STORE_KEY } from '../src/core/store.js'
import { emptyDocument, exportBackup, parseBackup } from '../src/core/schema.js'
import { replaceDocument } from '../src/state/session.js'

it.each(['sets','sports','bodyStats','plans'])('部分备份有 %s 归属而无训练人时，拒绝替换健康库，禁止猜归属',field=>{
  const live=JSON.stringify({...emptyDocument(),profiles:[{id:'good',name:'可用档案'}]})
  const m=new Map([[STORE_KEY,live],[BACKUP_KEY,live]])
  const storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}
  const t=JSON.stringify({[field]:[{id:'synthetic-record',profileId:'absent'}]})
  expect(()=>parseBackup(t)).toThrow(/缺少.*训练人/)
  expect(()=>replaceDocument(storage,t)).toThrow()
  expect([...m.values()]).toEqual([live,live])
})
it('确实没有训练记录的空全库与有训练人的旧版仍允许预览',()=>{
  expect(parseBackup(exportBackup(emptyDocument())).profiles).toEqual([])
  const legacy={profiles:[{id:'p',name:'示例'}],sets:[{id:'s',profileId:'p'}]}
  expect(parseBackup(JSON.stringify(legacy))).toMatchObject(legacy)
})
