import {it,expect} from 'vitest'
import {openSession,commitDocument} from '../src/state/session.js'
import {syncOnce} from '../src/core/cloudSync.js'
it.each([{}, {name:null}, {name:[]}, {name:{bad:'type'}}, {name:42}])('refuses a profile that would make the local store unreadable: %j',async(fields)=>{
 const kv=new Map()
 const db={getItem:k=>kv.get(k)??null,setItem:(k,v)=>kv.set(k,v),removeItem:k=>kv.delete(k)}
 const {document:base}=openSession(db),id=base.profiles[0].id
 const fresh={...base,sets:[{id:'today-set',profileId:id,day:'2026-12-25',updatedAt:'2026-12-25T13:00:00.000Z',reps:8}]}
 commitDocument(db,fresh) // snapshot still predates the new set
 const bad={kind:'profile',item_id:id,updated_at:'2026-12-25T13:15:00.000Z',deleted:false,rev:2,payload:{id,...fields}}
 const calls=[]
 const once=async row=>syncOnce({endpoint:'https://mock.invalid',roomKey:'test',anonKey:'test',document:fresh,cursor:1,lastPushAt:'2026-12-25T13:10:00.000Z',
   fetchImpl:async(url,opts)=>{const pull=url.endsWith('_pull');calls.push(pull?'pull':'push');return {ok:true,json:async()=>pull?[row]:{applied:JSON.parse(opts.body).p_items.length,kept:0}}}})
 await expect(once(bad)).rejects.toThrow(/训练人/)
 expect(calls).toEqual(['pull'])
 expect(openSession(db).document.sets.map(x=>x.id)).toEqual(['today-set'])
 const fixed=await once({...bad,payload:{id,name:'updated'}})
 expect(fixed.progress.cursor).toBe(2)
 commitDocument(db,fixed.document)
 const restarted=openSession(db)
 expect(restarted.warning).toBe('');expect(restarted.document.profiles.find(p=>p.id===id).name).toBe('updated')
 expect(restarted.document.sets.map(x=>x.id)).toEqual(['today-set'])
})
