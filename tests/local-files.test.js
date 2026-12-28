import {it,expect} from 'vitest'
import {emptyDocument,exportBackup,parseBackup,makeScheme} from '../src/core/schema.js'
import {weekFile,readWeek,addWeek} from '../src/core/planFile.js'
import {transferFile} from '../src/core/fileTransfer.js'
import {activeScheme} from '../src/core/plans.js'
const days=Object.fromEntries([1,2,3,4,5,6,7].map(i=>[i,{title:'练习',moves:i===1?[{name:'高位下拉',id:'preset:lat-pulldown',target:'3 组 × 8–12 次'}]:[]}]))
function sample(){
  const plans=['a','b'].map(profileId=>makeScheme({days,name:'原方案',active:true,profileId}))
  return {...emptyDocument(),profiles:[{id:'a',name:'甲'},{id:'b',name:'乙'}],plans,sets:[{profileId:'a',id:'row',day:'2026-10-01',reps:4}]}
}
it('adds one plan without copying owners or replacing history',()=>{
  const doc=sample(),file=weekFile(doc,'a')
  expect(file).not.toContain('profileId')
  const w=readWeek(file,doc)
  w.name='新计划'
  const out=parseBackup(exportBackup(addWeek(doc,'a',w)))
  expect(out.sets).toEqual(doc.sets)
  expect(out.plans).toHaveLength(3)
  expect(activeScheme(out,'b')).toEqual(doc.plans[1])
  expect(activeScheme(out,'a').previousSchemeId).toBe(doc.plans[0].id)
  expect(activeScheme(out,'a').days[1].moves[0].targetSets).toBe(3)
  expect(()=>addWeek(out,'a',w)).toThrow()
})
it('rejects wrong files, invalid weeks and unknown owners',()=>{
  const doc=sample(),f=JSON.parse(weekFile(doc,'a'))
  expect(()=>readWeek(exportBackup(doc),doc)).toThrow()
  expect(()=>parseBackup(JSON.stringify(f))).toThrow()
  expect(()=>addWeek(doc,'x',f)).toThrow()
  delete f.days[2]
  expect(()=>readWeek(JSON.stringify(f),doc)).toThrow()
})
it('never reports native cancellation or failed verification as saved',async()=>{
  const before=globalThis.window
  try {
    const w=globalThis.window=new EventTarget()
    for(const status of ['cancel','failed','saved','shared']){
      w.EasyProShell={saveJson(token){w.dispatchEvent(Object.assign(new Event('easy-file-result'),{detail:{token,status}}))}}
      const result=transferFile({filename:'test.json',text:'{}'})
      if(status==='failed')await expect(result).rejects.toThrow()
      else await expect(result).resolves.toContain(status==='cancel'?'取消':'已保存')
    }
  }finally{if(before===undefined)delete globalThis.window;else globalThis.window=before}
})