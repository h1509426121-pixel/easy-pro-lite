import { useEffect, useId, useRef, useState } from 'react'
import { localDate } from '../core/date.js'
import { exportBackup } from '../core/schema.js'
import { rangeOf, weekFile } from '../core/planFile.js'
import { transferFile } from '../core/fileTransfer.js'
import { Sheet } from './Sheet.jsx'
import Icon from './Icon.jsx'

// Presentation only: count existing records without changing the backup or its restore scope.
const BACKUP_FIELDS = [
  ['训练人', '位', data => data.profiles.length],
  ['训练记录', '组', data => data.sets.length],
  ['其他运动', '项', data => data.sports.length],
  ['身体数据', '条', data => data.bodyStats.length],
  ['周计划', '套', data => data.plans.filter(p => p.entryType === 'planScheme' && !p.archived).length],
  ['归档计划', '套', data => data.plans.filter(p => p.entryType === 'planScheme' && p.archived).length],
  ['其他计划记录', '条', data => data.plans.filter(p => p.entryType !== 'planScheme').length],
  ['自定义动作', '个', data => data.movements.length],
  ['活动', '条', data => data.activities?.length || 0],
  ['恢复原件', '份', data => data.correctionBackups?.length || 0],
]
const displayDay = day => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  return match ? `${match[1]}年${Number(match[2])}月${Number(match[3])}日` : day
}
export function BackupDateRange({data}) {
  const raw = rangeOf(data)
  const [first,last] = raw.split(' 至 ')
  return <span>{last && last !== first ? `${displayDay(first)} 至 ${displayDay(last)}` : displayDay(first)}</span>
}
export function BackupComparison({before,after}) {
  // Keep separate identities even when two people share a nickname or the totals match.
  const roster = doc => {
    const rows = new Map(doc.profiles.map(p => [p.id, {name:p.name, groups:0}]))
    for (const set of doc.sets) { const row = rows.get(set.profileId); if (row) row.groups++ }
    return rows
  }
  const local = roster(before), incoming = roster(after)
  const people = new Set([...local.keys(), ...incoming.keys()])
  const groups = person => person ? `${person.groups} 组` : '无档案'
  return <>
    <p className="t-cap backup-comparison-head">本机 → 文件</p>
    <dl className="backup-comparison">
      {BACKUP_FIELDS.map(([label,unit,count])=>{
        const a=count(before), b=count(after)
        return (a || b) ? <div key={label}><dt>{label}</dt><dd>{a === b ? `${a} ${unit}` : `${a} ${unit} → ${b} ${unit}`}</dd></div> : null
      })}
    </dl>
    {people.size>0&&<dl className="backup-comparison backup-profile-counts" aria-label="训练人组数：本机与文件">
      {Array.from(people,id=>{
        const a=local.get(id), b=incoming.get(id)
        const name=a && b && a.name!==b.name ? a.name+' → '+b.name : (b||a).name
        return <div key={id}><dt>{name}</dt><dd>{a && b && a.groups===b.groups ? groups(b) : groups(a)+' → '+groups(b)}</dd></div>
      })}
    </dl>}
    <p className="t-sub">文件内记录：<BackupDateRange data={after}/></p>
  </>
}
export function ExportDialog({data,profile,label,plan=false,open,onClose,layers,layerId}) {
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [manual,setManual]=useState('')
  const running=useRef(false)
  useEffect(()=>layers?.registerBackGuard?.(layerId,()=>!running.current),[layers?.registerBackGuard,layerId])
  const filename='easy-pro-'+(plan?'week-':'backup-')+localDate()+'.json'
  const run=async action=>{
    if(running.current)return
    running.current=true
    setBusy(true)
    setMessage('正在处理…')
    try {
      const text=plan?weekFile(data,profile.id):exportBackup(data)
      if(action==='copy'){
        try { await navigator.clipboard.writeText(text) } catch {
          setManual(text);setMessage('请手动复制下方内容。');return
        }
        setMessage('已复制。请尽快保存为本地 .json 文件，剪贴板可能清空。')
      }else setMessage(await transferFile({text,filename},action==='share'))
    }catch(e){setMessage(e.name==='AbortError'?'已取消':('操作未完成。'+(e.message||'请重试。')))}
    finally{running.current=false;setBusy(false)}
  }
  return <Sheet open={open} label={label} onClose={onClose} beforeDismiss={()=>!running.current} className="export-file-sheet">
    <header className="sheet-head"><h2 className="t-head">{label}</h2><button type="button" className="icon-btn" aria-label="关闭" onClick={onClose} disabled={busy}><Icon name="close" size={18}/></button></header>
    <div className="sheet-body stack">
      <ul className="list-group">
        <li><button type="button" className="list-row" disabled={busy} onClick={()=>run('save')}>保存文件</button></li>
        <li><button type="button" className="list-row" disabled={busy} onClick={()=>run('share')}>{window.EasyProShell?.saveJson?'保存并分享':'分享文件'}</button></li>
        <li><button type="button" className="list-row" disabled={busy} onClick={()=>run('copy')}>复制内容</button></li>
      </ul>
      <p className="t-sub">{plan?'仅导出当前训练人的周计划。':'含所有训练人的记录，请仅分享给可信对象。'}</p>
      {message&&<p role="status" className="t-sub">{message}</p>}
      {manual&&<textarea aria-label="手动复制" className="input" style={{width:'100%',maxHeight:144,resize:'vertical'}} rows={4} readOnly value={manual} onFocus={e=>e.target.select()}/>}
      {window.EasyProShell&&!window.EasyProShell.saveJson&&<p className="t-sub">旧版安卓可复制内容，在浏览器打开以下地址保存。<br/>{new URL('save-file.html',window.location.href.startsWith('https:')?window.location.href:'https://h1509426121-pixel.github.io/easy-pro-lite/').href}</p>}
    </div>
  </Sheet>
}

export function ExportRow({data,profile,label,plan=false,standalone=false,layers}) {
  const layerId='local-export-'+useId()
  const [localOpen,setLocalOpen]=useState(false)
  const open=layers?layers.isOpen(layerId):localOpen
  const mounted=layers?layers.isMounted(layerId):localOpen
  const close=()=>layers?layers.close(layerId):setLocalOpen(false)
  return <>
    <button type="button" aria-haspopup="dialog" className={standalone?'btn btn-ghost':'list-row'} onClick={()=>layers?layers.open(layerId):setLocalOpen(true)}>
      <span className="list-main"><span className="list-title">{label}</span></span>
      {!standalone&&<Icon name="chevron" size={16}/>}
    </button>
    {mounted&&<ExportDialog data={data} profile={profile} label={standalone?'导出备份文件':label} plan={plan} open={open} onClose={close} layers={layers} layerId={layerId}/>}
  </>
}
