import FilePickerLabel from './FilePickerLabel.jsx'
import {useEffect,useRef,useState} from 'react'
import {Sheet} from './Sheet.jsx'
import Icon from './Icon.jsx'
import {Checkmark,ChoiceField} from './InlineControl.jsx'
import {useStore} from '../state/StoreContext.jsx'
import {addDays,shortDate} from '../core/date.js'
import {resolveDayType,getLogicalDate} from '../core/nutritionDate.js'
import {materializeNutrition,scopeKey,WATER_GOAL} from '../core/nutritionSchema.js'
import {deriveNutritionAdvice,mealEvidenceKey,makeNutritionEstimate} from '../core/nutritionAdvice.js'
import {nutritionStore} from '../core/nutritionStore.js'
import {exportNutritionBackup,parseNutritionBackup} from '../core/nutritionBackup.js'
import {transferFile} from '../core/fileTransfer.js'
import useNutrition from '../hooks/useNutrition.js'
import './nutrition.css'

const choices={
 breakfast:[['standard','标准早餐'],['light_carb','轻量碳水'],['skipped','没吃']],
 lunch:[['balanced','均衡'],['high_carb_low_protein','碳水多・蛋白少'],['heavy_oil_sodium','油盐较多']],
 dinner:[['chicken','鸡肉'],['beef','牛肉'],['shrimp','虾'],['fish_tofu','鱼和豆腐'],['eat_out','外食']],
}
function Toggle({label,description,checked,disabled,onClick}){
 return <button type="button" className="nutrition-row nutrition-toggle" aria-label={label} aria-pressed={checked} disabled={disabled} onClick={onClick}>
  <span className="nutrition-label">{label}{description&&<small>{description}</small>}</span>
  <Checkmark checked={checked} className="nutrition-check"/>
 </button>
}
function Meal({label,kind,value,edit,disabled,openPicker}){
 const options=[{value:'',label:'未记录'},...choices[kind].map(([value,label])=>({value,label}))]
 const display=options.find(option=>option.value===(value??''))?.label??'未记录'
 return <div className="nutrition-row nutrition-meal-row"><span>{label}</span>
  <ChoiceField label={label} value={value} display={display} disabled={disabled} onClick={()=>openPicker?.({
   title:label, options, value:value??'', onPick:next=>edit({['meals.'+kind]:next||null}),
  })}/></div>
}
const estimateInputs=[['foodProteinG','食物蛋白（不含乳清，g）',1000],['wheyProteinG','每勺乳清蛋白（g）',100],['calciumMg','已摄入钙（mg）',20000],['sodiumMg','已摄入钠（mg）',50000]]
function EstimateEditor({log,edit,busy}){
 const same=log.estimate?.mealKey===mealEvidenceKey(log)
 const current=same?log.estimate:null
 const [values,setValues]=useState(()=>Object.fromEntries(estimateInputs.map(([k])=>[k,current&&(current.wheyScoops===log.supplements.wheyScoops||k==='foodProteinG'||k==='wheyProteinG')?(current[k]??''):(k==='wheyProteinG'?log.estimate?.wheyProteinG??'':'')])))
 const [err,setErr]=useState('')
 async function save(e){
  e.preventDefault()
  try{
   const v=Object.fromEntries(estimateInputs.map(([k])=>[k,values[k]===''?null:Number(values[k])]))
   const estimate=makeNutritionEstimate(log,v)
   if(await edit({estimate}))setErr('')
  }catch{setErr('请填写有效整数，未知留空。')}
 }
 return <details className="more nutrition-estimate"><summary>营养估算（选填）<Icon name="chevronDown" size={14}/></summary>
 <p className="t-cap">按实际餐量和包装标签估算，未知留空。个人蛋白目标120–140 g；钙参考800 mg，钠少于2000 mg。牛奶钙含量以标签为准。</p>
 <form onSubmit={save}>{estimateInputs.map(([k,label,max])=><label className="nutrition-row nutrition-estimate-input" key={k}><span>{label}</span><input className="input" type="number" inputMode="numeric" aria-label={label} min={k==='wheyProteinG'?1:0} max={max} step="1" placeholder="未知" value={values[k]} onChange={e=>setValues(v=>({...v,[k]:e.target.value}))}/></label>)}
 <button className="btn btn-ghost" disabled={busy} type="submit">保存估算</button>{err&&<p role="alert" className="t-cap">{err}</p>}</form>
 </details>
}
export default function NutritionSheet({open,onClose,account,openDate,openPicker}){
 const {document,device,profile}=useStore()
 if(account && (!account.ownerId||account.profileId!==profile.id))return <Sheet open={open} onClose={onClose} label="今日营养"><header className="sheet-head"><h2 className="t-head">今日营养</h2><button className="icon-btn" aria-label="关闭" onClick={onClose}><Icon name="close" size={18}/></button></header><div className="sheet-body"><p role="alert">当前营养档案未核验，原记录保留。</p></div></Sheet>
 const verified=account?.profileId===profile.id&&account?.ownerId
 const scope={profileId:profile.id,...(verified?{ownerId:account.ownerId}:{})}
 return <NutritionContent key={scopeKey(scope)} {...{open,onClose,scope,profile,document,device,openDate,openPicker}} access={verified?account:null}/>
}
function NutritionContent({open,onClose,scope,profile,document,device,access,openDate,openPicker}){
 const {today,date,setDate,loaded,error,busy,edit,refresh,enableSync}=useNutrition(scope,open,access)
 const [preview,setPreview]=useState(null),[backupMsg,setBackupMsg]=useState(''),[backupBusy,setBackupBusy]=useState(false),[copyText,setCopyText]=useState('')
 const [note,setNote]=useState(null),alive=useRef(true)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 useEffect(()=>{setNote(null)},[date])
 const l=loaded?.row,log=l?materializeNutrition(date,l.fields,resolveDayType(document,device,profile.id,date),l.updatedAt):null
 const advice=log?deriveNutritionAdvice(log):null
 const toggle=(key,value)=>()=>edit({[key]:!value})
 const check=(label,description,key,value)=> <Toggle {...{label,description,checked:value,disabled:busy,onClick:toggle(key,value)}}/>
 async function exportFile(){
  setBackupBusy(true);setBackupMsg('')
  try{const text=await exportNutritionBackup(nutritionStore,scope);if(alive.current){try{setBackupMsg(await transferFile({filename:'easy-pro-nutrition-'+today+'.json',text}))}catch(e){setCopyText(text);throw e}}}
  catch(e){if(alive.current)setBackupMsg(e.message||'导出失败，请重试。')}
  finally{if(alive.current)setBackupBusy(false)}
 }
 async function importFile(event){
  const file=event.target.files?.[0];event.target.value='';if(!file)return
  setBackupMsg('');setPreview(null);setBackupBusy(true)
  try{if(file.size>8*1024*1024)throw Error('营养备份文件过大');const p=await parseNutritionBackup(await file.text(),scope);if(alive.current)setPreview(p)}
  catch(e){if(alive.current)setBackupMsg(e.message||'读取失败，请重选文件。')}
  finally{if(alive.current)setBackupBusy(false)}
 }
 async function restore(){
  if(!preview||backupBusy)return
  setBackupBusy(true)
  try{const n=await nutritionStore.restoreMissing(scope,preview.rows);if(alive.current){setPreview(null);setBackupMsg('已补充 '+n+' 天，已有记录不变。');void access?.run?.()}}
  catch(e){if(alive.current)setBackupMsg('恢复失败，原有记录未替换。')}
  finally{if(alive.current)setBackupBusy(false)}
 }
 return <Sheet open={open} onClose={onClose} label="今日营养" className="nutrition-sheet">
  <header className="sheet-head"><h2 className="t-head">今日营养</h2><button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}><Icon name="close" size={18}/></button></header>
  <div className="sheet-body nutrition-body">
   <div className="nutrition-day cal-head">
    <button className="icon-btn is-quiet" type="button" aria-label="前一天" onClick={()=>setDate(addDays(date,-1))}><Icon name="back" size={16}/></button>
    <div className="nutrition-date"><button type="button" className="nutrition-date-button cal-title cal-title-btn" aria-label="营养日期" data-date={date} onClick={()=>openDate?.({value:date,onPick:d=>{if(d<=getLogicalDate())setDate(d)},title:'选择营养日期',todayOverride:today,maxDay:today,showTrainingMarks:false})}><span>{date===today?'今天 · ':''}{shortDate(date)}</span><Icon name="chevronDown" size={14}/></button><span className="t-cap">{profile.name||'当前训练人'}</span></div>
    <button className="icon-btn is-quiet" type="button" aria-label="后一天" disabled={date>=today} onClick={()=>setDate(addDays(date,1))}><Icon name="chevron" size={16}/></button>
   </div>
   {error&&<p className="error" role="alert">{error} <button type="button" className="btn btn-sm" onClick={refresh}>重试</button></p>}
   {!log&&!error&&<p role="status" className="t-sub">正在读取…</p>}
   {log&&<>
    <div className="segmented nutrition-day-type" role="group" aria-label="当天类型">
     {['training','rest'].map(t=><button key={t} type="button" className={'nutrition-seg'+(log.dayType===t?' is-active':'')} aria-pressed={log.dayType===t} disabled={busy} onClick={()=>edit({dayType:t,dayTypeManualOverride:true})}>{t==='training'?'训练日':'休息日'}</button>)}
    </div>
    {log.dayTypeManualOverride&&<button className="nutrition-auto text-btn" type="button" disabled={busy} onClick={()=>edit({dayTypeManualOverride:false})}>恢复自动判断</button>}
    <div className="nutrition-status" aria-label="营养状态">{[['蛋白',advice.protein],['钙',advice.calcium],['控钠',advice.sodium]].map(([label,status])=><span key={label} data-status={status.status}><i aria-hidden="true"/><span>{label} {status.label}</span></span>)}</div>
    <section className="nutrition-section"><h3 className="t-head">饮食</h3>
     <Meal label="早餐" kind="breakfast" value={log.meals.breakfast} {...{edit,disabled:busy,openPicker}}/>
     <Meal label="午餐" kind="lunch" value={log.meals.lunch} {...{edit,disabled:busy,openPicker}}/>
     {check('加餐','无糖酸奶150 g · 原味坚果15–20 g','meals.snackDone',log.meals.snackDone)}
     {log.dayType==='training'&&check('练前香蕉',null,'meals.preWorkoutBanana',log.meals.preWorkoutBanana)}
     <Meal label="晚餐" kind="dinner" value={log.meals.dinner} {...{edit,disabled:busy,openPicker}}/>
     {advice.dinner&&<p className="t-cap nutrition-hint">{advice.dinner}</p>}
     {check('额外蔬果',null,'meals.extraGreens',log.meals.extraGreens)}
     {check('加碘盐','本周 '+loaded.salt+'/3 天（个人记录目标）','meals.usedIodizedSalt',log.meals.usedIodizedSalt)}
    </section>
    <section className="nutrition-section"><h3 className="t-head">补剂</h3>
     {check('益生菌','早 · ≤40℃温凉水，按说明','supplements.probiotic',log.supplements.probiotic)}
     {check('鱼油 + D3','午','supplements.fishOilAndD3',log.supplements.fishOilAndD3)}
     {check('肌酸','全天 · 个人计划3–5 g','supplements.creatine',log.supplements.creatine)}
     <div className="nutrition-row"><span className="nutrition-label">乳清<small>{advice.whey}</small></span><div className="segmented nutrition-scoops" role="group" aria-label="乳清勺数">{[0,1,2].map(n=><button key={n} type="button" aria-label={n+'勺'} className={log.supplements.wheyScoops===n?'is-active':''} aria-pressed={log.supplements.wheyScoops===n} disabled={busy} onClick={()=>edit({'supplements.wheyScoops':n})}>{n}</button>)}</div></div>
     {check('甘氨酸镁','睡前','supplements.magnesium',log.supplements.magnesium)}
     <EstimateEditor key={date+'|'+mealEvidenceKey(log)+'|'+log.supplements.wheyScoops} {...{log,edit,busy}}/>
    </section>
    <section className="nutrition-section"><h3 className="t-head">饮水</h3><div className="nutrition-water"><span><strong>{log.waterMl}</strong><span className="unit"> / {WATER_GOAL} ml</span></span><div className="nutrition-water-actions"><button className="step-btn btn btn-ghost" type="button" aria-label="减500毫升" disabled={log.waterMl===0} onClick={()=>edit({},-500)}>−</button><button type="button" className="btn btn-primary" onClick={()=>edit({},500)}>+500</button></div></div></section>
    <section className="nutrition-section"><h3 className="t-head">明日准备</h3>{check('冻肉已移至冷藏','', 'thawedNextMeat',log.thawedNextMeat)}
     {log.supplements.magnesium&&!log.thawedNextMeat&&<p className="t-cap nutrition-hint">记得冷藏解冻明天的冻肉。</p>}
     <details className="more"><summary>食品安全<Icon name="chevronDown" size={14}/></summary><p className="t-cap">提前冷藏解冻，不在室温化冻；生熟剪刀、容器分开。800W微波用适用容器加盖留缝，分段加热、翻动；鸡肉及复热饭菜用探针确认最冷中心处≥74℃，按包装说明静置，不凭固定分钟数或肉色判断熟度。倒净多余肉类血水与冻菜解冻腥汤，避免汁液溅洒，不冲洗生肉；冻菜按包装加热。剩菜2小时内密封冷藏（高温环境1小时内）。</p></details>
    </section>
    <section className="nutrition-section nutrition-more"><details className="more"><summary>备注与备份<Icon name="chevronDown" size={14}/></summary>
     <label className="nutrition-note"><span className="t-sub">备注（选填）</span><textarea className="input" maxLength={300} value={note??log.note} onChange={e=>setNote(e.target.value)} rows={2} placeholder="例如外食内容"/></label>
     {note!==null&&note!==log.note&&<button type="button" className="btn btn-ghost" disabled={busy} onClick={async()=>{if(await edit({note}))setNote(null)}}>保存备注</button>}
     <div className="nutrition-backup-actions"><button type="button" className="btn btn-ghost" disabled={backupBusy} onClick={exportFile}>导出备份</button><FilePickerLabel className="btn btn-ghost nutrition-file">恢复备份<input aria-label="恢复营养备份" type="file" accept=".json,application/json" disabled={backupBusy} onChange={importFile}/></FilePickerLabel></div>
     {preview&&<div><p className="t-sub">{preview.count} 天营养记录，仅补充缺失日期。</p><button className="btn btn-primary" type="button" disabled={backupBusy} onClick={restore}>确认补充</button><button className="btn btn-ghost" disabled={backupBusy} onClick={()=>setPreview(null)}>取消</button></div>}
     {backupMsg&&<p className="t-cap" role="status">{backupMsg}</p>}{copyText&&<label className="nutrition-note"><span>手动复制备份</span><textarea className="input readonly-preview" aria-label="备份内容" readOnly rows={4} value={copyText} onFocus={e=>e.target.select()}/></label>}
     {access?.available?<><p className="t-cap">开启后同步当前本人档案的营养记录，不共享给搭子。</p><Toggle label="私人营养同步" checked={loaded.meta.enabled} onClick={()=>enableSync(!loaded.meta.enabled)}/>{loaded.meta.enabled&&<p className="t-cap" role="status">{access.status||'等待同步'}</p>}</>:<p className="t-cap">营养仅保存在本机当前档案，不共享。</p>}
    </details></section>
   </>}
  </div>
 </Sheet>
}
