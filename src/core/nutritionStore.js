import {scopeKey,validateNutritionOperation,validateNutritionPatch,validateNutritionRow,applyNutritionOperation,nutritionOperation} from './nutritionSchema.js'
import {validCalendarDay} from './schema.js'
const DB_NAME='easy-pro-nutrition-v1', DB_VERSION=1
const names=['dailyLogs','pendingOps','syncMeta']
const clone=v=>JSON.parse(JSON.stringify(v))
const revision=x=>typeof x==='string'&&/^(0|[1-9]\d{0,18})$/.test(x)&&BigInt(x)<=9223372036854775807n
const initial=key=>({key,scope:key,cursor:'0',enabled:false,seq:0})
const rowKey=(key,date)=>JSON.stringify([key,date])
const opKey=(key,id)=>JSON.stringify([key,id])
const emptyRow=(key,date)=>({key:rowKey(key,date),scope:key,date,fields:{},revision:'0',updatedAt:0})
function visible(row,ops){
 let fields={...row.fields},updatedAt=row.updatedAt
 for(const op of ops.filter(x=>x.date===row.date&&!x.done).sort((a,b)=>a.seq-b.seq)){
  if(op.onlyIfMissing&&Object.keys(fields).length)continue
  const {key,scope,seq,done,...edit}=op
  fields=applyNutritionOperation(fields,edit);updatedAt=Math.max(updatedAt,edit.updatedAt)
 }
 return {date:row.date,fields,updatedAt,revision:row.revision}
}
async function openDb(){
 if(!globalThis.indexedDB)throw Error('营养存储不可用')
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open(DB_NAME,DB_VERSION);let blocked=false
  req.onupgradeneeded=()=>{const db=req.result;for(const name of names)if(!db.objectStoreNames.contains(name)){const s=db.createObjectStore(name,{keyPath:'key'});s.createIndex('by_scope','scope')}}
  req.onblocked=()=>{blocked=true;reject(Error('营养存储暂被占用'))}
  req.onerror=()=>reject(req.error||Error('营养存储无法打开'))
  req.onsuccess=()=>{if(blocked)req.result.close();else{req.result.onversionchange=()=>req.result.close();resolve(req.result)}}
 })
}
/** All changes use one read-write transaction, including queue and acknowledgement.
 * Memory adapter is explicit and only used in tests; never a browser fallback. */
export function createNutritionStore({memory=false}={}){
 const cache=new Map(),listeners=new Set()
 let chain=Promise.resolve()
 function changed(key){for(const fn of listeners)try{fn(key)}catch{}}
 function transact(scope,write,fn){
  const key=scopeKey(scope)
  if(memory){
   const run=chain.then(()=>{const state=clone(cache.get(key)||{rows:[],ops:[],meta:initial(key)})
    const result=fn(state,key);if(write){cache.set(key,state);changed(key)}return clone(result)})
   chain=run.catch(()=>{});return run
  }
  return openDb().then(db=>new Promise((resolve,reject)=>{
   let tx;try{tx=db.transaction(names,write?'readwrite':'readonly')}catch(e){db.close();reject(e);return}
   const resultState={};let result,remaining=3,error
   tx.oncomplete=()=>{db.close();if(write)changed(key);resolve(result)}
   tx.onabort=tx.onerror=()=>{db.close();reject(error||tx.error||Error('营养记录未保存'))}
   const read=(name,prop)=>{const req=tx.objectStore(name).index('by_scope').getAll(key)
    req.onsuccess=()=>{
     resultState[prop]=req.result
     if(--remaining)return
     const state={rows:resultState.rows,ops:resultState.ops,meta:resultState.meta[0]||initial(key)}
     try{
      result=fn(state,key)
      if(write){
       // Put only current scope, never clear stores or touch another profile.
       for(const row of state.rows)tx.objectStore('dailyLogs').put(row)
       for(const op of state.ops)tx.objectStore('pendingOps').put(op)
       tx.objectStore('syncMeta').put(state.meta)
      }
     }catch(e){error=e;tx.abort()}
    }
   }
   read('dailyLogs','rows');read('pendingOps','ops');read('syncMeta','meta')
  }))
 }
 const find=(s,k,d)=>s.rows.find(r=>r.date===d)||emptyRow(k,d)
 function editState(s,k,scope,op){
  const existing=s.ops.find(x=>x.id===op.id)
  if(existing){
   const {key,scope:ignored,seq,done,...previous}=existing
   if(JSON.stringify(previous)!==JSON.stringify(op))throw Error('重复操作编号内容不一致')
   return visible(find(s,k,op.date),s.ops)
  }
  let row=find(s,k,op.date)
  if(!s.rows.includes(row))s.rows.push(row)
  const item={...op,key:opKey(k,op.id),scope:k,seq:++s.meta.seq,done:!scope.ownerId}
  s.ops.push(item)
  if(!scope.ownerId){
   if(!op.onlyIfMissing||!Object.keys(row.fields).length){row.fields=applyNutritionOperation(row.fields,op);row.updatedAt=op.updatedAt}
  }
  return visible(row,s.ops)
 }
 return {
  subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},
  async read(scope,date){if(!validCalendarDay(date))throw Error('日期无法核对');return transact(scope,false,(s,k)=>visible(find(s,k,date),s.ops))},
  async list(scope){return transact(scope,false,s=>s.rows.map(r=>visible(r,s.ops)).filter(r=>Object.keys(r.fields).length).sort((a,b)=>a.date.localeCompare(b.date)))},
  async edit(scope,op){validateNutritionOperation(op);return transact(scope,true,(s,k)=>editState(s,k,scope,clone(op)))},
  async pending(scope){return transact(scope,false,s=>s.ops.filter(x=>!x.done).sort((a,b)=>a.seq-b.seq).map(({key,scope,seq,done,...op})=>op))},
  async metadata(scope){return transact(scope,false,s=>s.meta)},
  async setEnabled(scope,enabled){if(enabled&&!scope.ownerId)throw Error('仅已核验账号可开启同步');return transact(scope,true,s=>{s.meta.enabled=enabled===true;return s.meta})},
  async acceptRemote(scope,rows,cursor,acked=[]){
   if(!scope.ownerId||!revision(cursor)||!Array.isArray(rows)||!Array.isArray(acked))throw Error('同步数据无法核对')
   rows.forEach(validateNutritionRow)
   return transact(scope,true,(s,k)=>{
    for(const remote of rows){
     let row=find(s,k,remote.date)
     if(BigInt(remote.revision)>BigInt(row.revision)){if(!s.rows.includes(row))s.rows.push(row);Object.assign(row,{fields:clone(remote.fields),revision:remote.revision,updatedAt:remote.updatedAt})}
    }
    for(const op of s.ops)if(acked.includes(op.id))op.done=true
    if(BigInt(cursor)>BigInt(s.meta.cursor))s.meta.cursor=cursor
    return true
   })
  },
  async restoreMissing(scope,rows){
   if(!Array.isArray(rows)||rows.length>10000)throw Error('营养备份格式错误')
   for(const row of rows){if(!validCalendarDay(row.date)||!Number.isSafeInteger(row.updatedAt)||row.updatedAt<0)throw Error('备份日期无法核对');validateNutritionPatch(row.fields,{allowWater:true})}
   return transact(scope,true,(s,k)=>{
    let count=0
    for(const row of rows){
     if(Object.keys(visible(find(s,k,row.date),s.ops).fields).length)continue
     const {waterMl=0,...patch}=row.fields
     const op=nutritionOperation(row.date,patch,waterMl,true);op.updatedAt=row.updatedAt;validateNutritionOperation(op)
     editState(s,k,scope,op);count++
    }
    return count
   })
  }
 }
}
export const nutritionStore=createNutritionStore()
