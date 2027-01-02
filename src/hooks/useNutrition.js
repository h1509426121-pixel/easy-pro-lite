import {useCallback,useEffect,useRef,useState} from 'react'
import {nutritionStore} from '../core/nutritionStore.js'
import {getLogicalDate} from '../core/nutritionDate.js'
import {scopeKey,nutritionOperation} from '../core/nutritionSchema.js'
import {weekStart,addDays,rolloverDay} from '../core/date.js'

export default function useNutrition(scope,open,access){
 const key=scopeKey(scope)
 const [today,setToday]=useState(getLogicalDate)
 const [date,setDate]=useState(getLogicalDate)
 const prevToday=useRef(today)
 useEffect(()=>{
  if(!open)return
  const refresh=()=>{const next=getLogicalDate();const previous=prevToday.current;prevToday.current=next;setToday(next);setDate(current=>rolloverDay(previous,current,next))}
  refresh();const timer=setInterval(refresh,15000)
  const visible=()=>{if(document.visibilityState!=='hidden')refresh()}
  window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',visible);document.addEventListener('resume',refresh)
  return()=>{clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',visible);document.removeEventListener('resume',refresh)}
 },[open])
 const identity=JSON.stringify([key,date]),active=useRef(identity);active.current=identity
 const [loaded,setLoaded]=useState(null),[error,setError]=useState(null),[busy,setBusy]=useState(false),seq=useRef(0),saving=useRef(false)
 const refresh=useCallback(async()=>{
  const n=++seq.current
  try{
   const [row,rows,meta]=await Promise.all([nutritionStore.read(scope,date),nutritionStore.list(scope),nutritionStore.metadata(scope)])
   if(active.current!==identity||n!==seq.current)return
   const start=weekStart(date),end=addDays(start,6)
   setLoaded({identity,row,meta,salt:rows.filter(r=>r.date>=start&&r.date<=end&&r.fields['meals.usedIodizedSalt']===true).length})
   setError(null)
  }catch{if(active.current===identity&&n===seq.current){setLoaded(null);setError({identity,text:'营养数据读取失败，请重试。'})}}
 },[key,date])
 useEffect(()=>{
  if(!open)return
  void refresh()
  const remove=nutritionStore.subscribe(changed=>{if(changed===key)void refresh()})
  return()=>{remove();seq.current++}
 },[open,refresh,key])
 const edit=async(patch={},delta=0)=>{
  if(active.current!==identity)return false
  if(saving.current&&delta===0)return false
  saving.current=true;setBusy(true)
  try{
   await nutritionStore.edit(scope,nutritionOperation(date,patch,delta))
   if(active.current===identity){await refresh();void access?.run?.()}
   return true
  }catch{if(active.current===identity)setError({identity,text:'未保存，请重试。原记录仍保留。'});return false}
  finally{saving.current=false;if(active.current===identity)setBusy(false)}
 }
 const enableSync=async(enabled)=>{
  if(active.current!==identity)return
  try{await nutritionStore.setEnabled(scope,enabled);await refresh();if(enabled)void access?.run?.()}
  catch{if(active.current===identity)setError({identity,text:'未能保存同步设置，请重试。'})}
 }
 return {today,date,setDate,loaded:loaded?.identity===identity?loaded:null,error:error?.identity===identity?error.text:'',busy,edit,refresh,enableSync}
}
