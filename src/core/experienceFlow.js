// Pure bounded session counters: no input values, screen content, identities or DOM fields enter storage.
const screenKeys=['map_open','training_open','plan_open','data_open']
export const screenUsageMetric=screen=>screenKeys[screen]??null
export function createSetExperience({record,now=()=>globalThis.performance.now()}={}){
  let opened=false,finished=false,start=null,clicks=0
  const count=(key,n=1)=>{try{if(n>0)record?.(key,n)}catch{/* non-essential diagnostics */}}
  const time=()=>{try{const t=now();return Number.isFinite(t)?t:null}catch{return null}}
  return {
    open(){if(opened||finished)return;opened=true;start=time();count('set_open')},
    click(){if(opened&&!finished)clicks=Math.min(clicks+1,100)},
    failed(){if(opened&&!finished)count('set_save_fail')},
    finish(success){if(!opened||finished)return;finished=true;count(success?'set_save_ok':'set_save_cancel');if(success){count('set_clicks',clicks);const end=time();if(start!==null&&end!==null&&end>=start&&end-start<=300_000){count('set_seconds',Math.max(1,Math.round((end-start)/1000)));count('set_timed_ok')}}}
  }
}
