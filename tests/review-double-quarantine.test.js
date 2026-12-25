import { expect, it } from 'vitest'
import { BACKUP_KEY, CORRUPT_KEY, STORE_KEY } from '../src/core/store.js'
import { openSession } from '../src/state/session.js'

const main = '{"sets": [\n'
const backup = '{"sets":[{"id":"synthetic-1","note":"合成样本"}],"profiles":"不完整"}'
function storage(deny=false) {
  const data = new Map([[STORE_KEY,main],[BACKUP_KEY,backup]])
  return {getItem:k=>data.get(k)??null,setItem:(k,v)=>{if(deny && k===CORRUPT_KEY) throw Error('quota'); data.set(k,v)},removeItem:k=>data.delete(k)}
}
const pair = {[STORE_KEY]:main,[BACKUP_KEY]:backup}
it('主档、快照均无效且内容不同：两份原文在启动轮换后及再次启动均可逐字节取回', () => {
  const s=storage()
  openSession(s)
  expect(JSON.parse(s.getItem(CORRUPT_KEY)).originals).toEqual(pair)
  openSession(s)
  expect(JSON.parse(s.getItem(CORRUPT_KEY)).originals).toEqual(pair)
})
it('双原件无法同时留存时，进入恢复锁；两键不动，导出包含两份不同原始文本', () => {
  const s=storage(true)
  const session=openSession(s)
  expect(s.getItem(STORE_KEY)).toBe(main)
  expect(s.getItem(BACKUP_KEY)).toBe(backup)
  expect(JSON.parse(session.recoveryRaw).originals).toEqual(pair)
})
it('两份均坏但完全相同：仍保全单份原文，不引入二次封装', () => {
  const s=storage(); s.setItem(BACKUP_KEY, main)
  openSession(s)
  expect(s.getItem(CORRUPT_KEY)).toBe(main)
})
