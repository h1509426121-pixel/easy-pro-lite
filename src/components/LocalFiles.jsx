import { useEffect, useRef, useState } from 'react'
import { localDate } from '../core/date.js'
import { exportBackup } from '../core/schema.js'
import { addWeek, rangeOf, readWeek, weekdays, weekFile } from '../core/planFile.js'
import { transferFile } from '../core/fileTransfer.js'

export function RecordSummary({data}) {
  return <p className="t-sub">{data.profiles.length} 位训练人 · {data.sets.length} 组 · {data.sports.length} 条运动 · {data.bodyStats.length} 条身体数据 · {data.plans.filter(p=>p.entryType==='planScheme'&&!p.archived).length} 套周计划<br/>{rangeOf(data)}</p>
}
export function ExportRow({data,profile,label,plan=false,standalone=false}) {
  const [open,setOpen]=useState(false)
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [manual,setManual]=useState('')
  const filename='easy-pro-'+(plan?'week-':'backup-')+localDate()+'.json'
  const run=async action=>{
    if(busy)return
    setBusy(true)
    setMessage('正在处理…')
    try {
      const text=plan?weekFile(data,profile.id):exportBackup(data)
      if(action==='copy'){
        try { await navigator.clipboard.writeText(text) } catch {
          setManual(text);setMessage('请长按下方文本，全选并复制。');return
        }
        setMessage('已复制。请立即粘贴到可信的本地文本文件并保存为 .json，系统剪贴板可能自动清空。')
      }else setMessage(await transferFile({text,filename},action==='share'))
    }catch(e){setMessage(e.name==='AbortError'?'已取消':('操作未完成。'+(e.message||'请重试。')))}
    finally{setBusy(false)}
  }
  return <>
    <button type="button" aria-expanded={open} className={standalone?'btn btn-ghost':'list-row'} onClick={()=>{setOpen(!open);setManual('');setMessage('')}} disabled={busy}>
      <span className="list-main"><span className="list-title">{label}</span></span>
      {!standalone&&<span className="list-side">{open?'收起':'›'}</span>}
    </button>
    {open&&<div className="preview backup-preview" style={{width:'100%',overflowWrap:'anywhere'}}>
      <p className="t-head">{filename}</p>
      {plan?<p className="t-sub">{profile.name} · 仅导出启用的周计划，包含每日备注。</p>:<><RecordSummary data={data}/><p className="t-sub">完整备份含所有训练人的私人数据，请只保存或分享给可信对象。</p></>}
      <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={()=>run('save')}>保存文件</button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>run('share')}>{window.EasyProShell?.saveJson?'保存并分享':'分享文件'}</button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={()=>run('copy')}>复制内容</button>
      </div>
      <p role="status" className="t-sub">{message}</p>
      {manual&&<textarea aria-label="手动复制" style={{width:'100%'}} readOnly value={manual} onFocus={e=>e.target.select()}/>}
      {window.EasyProShell&&!window.EasyProShell.saveJson&&<p className="t-sub">旧安卓包请复制内容后，在手机浏览器打开以下地址粘贴保存。<br/>{new URL('save-file.html',window.location.href.startsWith('https:')?window.location.href:'https://h1509426121-pixel.github.io/easy-pro-lite/').href}</p>}
    </div>}
  </>
}

export function WeekFiles({data,profile,commit}) {
  const [pending,setPending]=useState(null)
  const [message,setMessage]=useState('')
  const ticket=useRef(0)
  useEffect(()=>()=>{ticket.current++},[])
  const select=async event=>{
    const file=event.target.files?.[0]
    event.target.value=''
    if(!file)return
    const mine=++ticket.current
    setPending(null);setMessage('正在读取…')
    try{
      if(file.size>1000000)throw Error('请选择小于 1 MB 的周计划。')
      const week=readWeek(await file.text(),data)
      if(mine!==ticket.current)return
      setPending({week,source:data});setMessage('')
    }catch(e){if(mine===ticket.current)setMessage(e.message)}
  }
  const apply=()=>{
    try{
      if(pending.source!==data)throw Error('数据已变化，请重新选择文件。')
      const next=addWeek(data,profile.id,pending.week)
      if(commit(next,{expectedDocument:data,onError:setMessage}))setMessage('已为'+profile.name+'启用「'+pending.week.name+'」。旧计划已保留。')
    }catch(e){setMessage(e.message)}
    setPending(null)
  }
  return <section className="group">
    <p className="t-head">周计划 · {profile.name}</p>
    <ul className="list-group">
      <li><ExportRow data={data} profile={profile} label="导出周计划" plan/></li>
      <li><label className="list-row file-btn">导入周计划<input type="file" accept=".json,application/json" onChange={select}/></label></li>
    </ul>
    <p className="t-sub" role="status">{message}</p>
    {pending&&<div className="preview backup-preview" style={{overflowWrap:'anywhere'}}>
      <p className="t-head">{pending.week.name}</p>
      {weekdays.map(i=>{
        const day=pending.week.days[i]
        return <details key={i}><summary className="list-row">周{'一二三四五六日'[i-1]} · {day.moves.length?day.title:'休息'} {day.moves.length>0&&day.moves.length+' 个动作'}</summary>
          {day.moves.map(m=><p className="t-sub" key={m.id}>{m.name}　{m.target}</p>)}<p className="t-sub">{day.note}</p>
        </details>
      })}
      <p className="t-sub">只给「{profile.name}」新增并启用本计划。保留旧计划、训练记录及其他训练人的数据。</p>
      <button type="button" className="btn btn-primary" onClick={apply}>为{profile.name}启用</button>
      <button type="button" className="btn btn-ghost" onClick={()=>setPending(null)}>取消</button>
    </div>}
  </section>
}