import { useMemo, useRef, useState } from 'react'
import { useStore } from '../state/StoreContext.jsx'
import Icon from '../components/Icon.jsx'
import { Sheet } from '../components/Sheet.jsx'
import { movementPickerOptions } from '../components/movementPicker.js'
import { filterPickerOptions } from '../components/PickerSheet.jsx'
import { suppressGestureClick } from '../core/gestureClick.js'
import { describeSet } from '../core/movements.js'
import {
  PERSONAL_GYM_COLUMNS, PERSONAL_GYM_ROWS, PERSONAL_GYM_LIMIT,
  personalGymMapFor, personalGymAddChoices, addPersonalStations,
  movePersonalStation, removePersonalStation, renamePersonalStation, updatePersonalGymMap, personalStationContext, personalMachineChoices,
} from '../core/personalGymMap.js'
import '../ux-personal-gym.css'

const ADD_LAYER='personal-gym-add'
const RENAME_LAYER='personal-gym-rename'

function StationPicker({candidates,available,open,onClose,onSave,error}){
  const [query,setQuery]=useState('')
  const [selected,setSelected]=useState([])
  const choices=useMemo(()=>{
    const items=movementPickerOptions(candidates.map(c=>({id:c.movementId,name:c.name,trainingChoice:'portable'})),{gymMode:'generic'}).items
    const byId=new Map(items.map(item=>[item.value,item]))
    return candidates.map(c=>{
      const item=byId.get(c.movementId)||{}
      return {...item,value:c.key,movementId:c.movementId,label:c.label,sub:c.name,aliases:[c.name,...(item.aliases||[])],candidate:c}
    })
  },[candidates])
  const visible=query.trim()?filterPickerOptions(choices,{query,movementList:true}):choices
  const toggle=c=>setSelected(prev=>prev.some(item=>item.candidate.key===c.key)
    ?prev.filter(item=>item.candidate.key!==c.key)
    :prev.length<available?[...prev,{candidate:c,label:c.label}]:prev)
  const edit=(key,label)=>setSelected(prev=>prev.map(item=>item.candidate.key===key?{...item,label}:item))
  const complete=selected.length>0&&selected.every(item=>item.label.trim())
  return <Sheet open={open} onClose={onClose} label="添加器械" className="sheet-tall personal-gym-sheet">
    <header className="sheet-head"><h2 className="t-head">添加器械</h2><button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18}/></button></header>
    <div className="sheet-tools">
      <label className="picker-search"><Icon name="search" size={16}/><input type="search" className="input" aria-label="搜索器械或动作" placeholder="搜索器械或动作" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <p className="t-sub">可多选，添加后自动排列。</p>
    </div>
    <div className="sheet-body">
      <div className="list-group personal-gym-choices">
        {visible.map(({candidate:c})=>{
          const item=selected.find(item=>item.candidate.key===c.key)
          const editable=!c.loadContext.startsWith('machine:')
          return <div className="personal-gym-choice" key={c.key}>
            <button type="button" className="list-row" aria-label={'添加 '+c.label+' '+c.name} aria-pressed={Boolean(item)} disabled={!item&&selected.length>=available} onClick={()=>toggle(c)}>
              <span className="list-main"><span className="list-title">{c.label}</span>{c.label!==c.name&&<span className="t-sub">{c.name}</span>}</span>
              {c.recent&&<span className="tag">近期使用</span>}
              {item?<Icon name="check" size={20} className="is-picked"/>:<span aria-hidden="true" className="personal-gym-plus">＋</span>}
            </button>
            {item&&editable&&<div className="personal-gym-choice-name stack">
              {c.reference&&<p className="t-sub">未标器械的记录：{c.reference.day} · {describeSet(c.reference,{explicitTotal:true})}{c.reference.uncertain?' · 待确认':''}</p>}
              {c.reference&&<p className="t-sub">旧记录保留原样，下一组起使用此名称。</p>}
              <input aria-label="器械名称" className="input" value={item.label} maxLength={40} onChange={e=>edit(c.key,e.target.value)} placeholder="自定义器械名称"/>
            </div>}
          </div>
        })}
      </div>
      {visible.length===0&&<p className="empty">没有找到器械，可搜索训练动作后自定义名称。</p>}
    </div>
    {error&&<p role="alert" className="t-sub personal-gym-error sheet-inline-error">{error}</p>}
    <footer className="sheet-foot"><button type="button" className="btn btn-primary" disabled={!complete} onClick={()=>onSave(selected.map(item=>({...item,label:item.label.trim()})))}>{selected.length>1?'添加 '+selected.length+' 台器械':'添加'}</button></footer>
  </Sheet>
}

export default function PersonalGymPage({day,pick,onCancelPick,onReturnToTraining,onStartPersonalSet,onHideMap,layers}){
  const {document,profile,commit}=useStore()
  const [arranging,setArranging]=useState(false)
  const [selected,setSelected]=useState('')
  const [label,setLabel]=useState('')
  const [error,setError]=useState('')
  const [dragTarget,setDragTarget]=useState(null)
  const [pickerNonce,setPickerNonce]=useState(0)
  const grid=useRef(null),drag=useRef(null)
  const map=personalGymMapFor(profile)
  const candidates=useMemo(()=>personalGymAddChoices(document,profile.id,day),[document,profile.id,day])
  const active=map.stations.find(s=>s.id===selected)
  const lastRow=Math.max(-1,...map.stations.map(s=>s.y))+1
  const rows=Math.min(PERSONAL_GYM_ROWS,arranging?Math.max(3,lastRow+1):lastRow)
  const persist=next=>{
    if(!next){setError('请换个名称或位置再试。');return false}
    const nextDocument=updatePersonalGymMap(document,profile.id,next)
    if(!nextDocument)return false
    setError('')
    return commit(nextDocument,{expectedDocument:document,onError:setError})
  }
  const showAdd=()=>{setPickerNonce(n=>n+1);setError('');layers.open(ADD_LAYER)}
  const finishAdd=()=>{setError('');layers.close(ADD_LAYER)}
  const add=choices=>{
    const next=addPersonalStations(map,choices,candidates)
    if(!next){setError('器械或名称有变化，请重新选择或改名。');return}
    if(persist(next))finishAdd()
  }
  const rename=()=>{
    if(!active)return
    setLabel(active.label);setError('');layers.open(RENAME_LAYER)
  }
  const saveName=e=>{
    e.preventDefault()
    if(!active)return
    // All dates matter for a collision, including future entries. No old
    // identity is guessed or merged by changing the shortcut name.
    const known=personalMachineChoices(document,profile.id,active.movementId,'9999-12-31').map(c=>c.value)
    if(persist(renamePersonalStation(map,active.id,label.trim(),known)))layers.close(RENAME_LAYER)
  }
  const toggleArrange=()=>{
    setError('');setSelected('');setArranging(!arranging)
  }
  const clickCell=(tile,x,y)=>{
    if(arranging){
      if(!active){if(tile)setSelected(tile.id);return}
      if(tile?.id===active.id){setSelected('');return}
      if(persist(movePersonalStation(map,active.id,x,y)))setSelected('')
      return
    }
    if(tile&&typeof onStartPersonalSet==='function'){
      const context=personalStationContext(document,profile.id,tile,day)
      if(context)onStartPersonalSet(context)
    }
  }
  const hitIndex=e=>{
    const hit=e.currentTarget.ownerDocument.elementFromPoint(e.clientX,e.clientY)?.closest('[data-gym-cell]')
    return hit&&grid.current?.contains(hit)?Number(hit.dataset.gymCell):null
  }
  const dragStart=(e,tile)=>{
    if(!arranging||!tile||e.isPrimary===false||(e.pointerType==='mouse'&&e.button!==0)||drag.current)return
    drag.current={pointer:e.pointerId,id:tile.id,x:e.clientX,y:e.clientY,moved:false}
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const dragMove=e=>{
    const state=drag.current
    if(!state||state.pointer!==e.pointerId)return
    if(!state.moved&&Math.hypot(e.clientX-state.x,e.clientY-state.y)<10)return
    state.moved=true
    setDragTarget(hitIndex(e))
  }
  const dragEnd=(e,cancelled=false)=>{
    const state=drag.current
    if(!state||state.pointer!==e.pointerId)return
    drag.current=null;setDragTarget(null)
    if(!state.moved)return
    suppressGestureClick(e)
    const index=cancelled?null:hitIndex(e)
    if(index!==null&&persist(movePersonalStation(map,state.id,index%PERSONAL_GYM_COLUMNS,Math.floor(index/PERSONAL_GYM_COLUMNS))))setSelected('')
  }
  if(pick)return <div className="page-inner"><section className="card stack"><p className="t-body">从训练页选择动作即可记录。</p><button type="button" className="btn btn-primary" onClick={onCancelPick}>返回训练</button></section></div>
  const canAdd=map.stations.length<PERSONAL_GYM_LIMIT&&candidates.length>0
  const adding=layers.isMounted(ADD_LAYER)
  const renaming=layers.isMounted(RENAME_LAYER)
  return (
    <div className="page-inner stack personal-gym" data-personal-gym>
      <div className="personal-gym-heading"><h2 className="t-head">我的健身房</h2>
        {map.stations.length>0&&<button type="button" className="text-btn" onClick={toggleArrange}>{arranging?'完成':'调整位置'}</button>}
      </div>
      {!map.stations.length&&<section className="card stack personal-gym-empty">
        <Icon name="pin" size={38}/>
        <h3 className="t-head">这里还没有器械</h3>
        <button type="button" className="btn btn-primary" onClick={()=>canAdd?showAdd():onReturnToTraining?.()}>{canAdd?'添加器械':'开始训练'}</button>
      </section>}
      {map.stations.length>0&&<section className="card stack personal-gym-card" data-editing={arranging?'true':undefined}>
        {arranging&&<div className="row personal-gym-controls"><p className="t-sub">{active?'选个新位置':'拖动或点选器械'}</p>
          {!active&&onHideMap&&<button type="button" className="text-btn" onClick={onHideMap}>收起地图</button>}
          {active&&<button type="button" className="text-btn" onClick={rename}>改名</button>}
          {active&&<button type="button" className="text-btn is-danger" onClick={()=>{if(persist(removePersonalStation(map,active.id)))setSelected('')}}>移除</button>}
        </div>}
        <div ref={grid} className="personal-gym-grid" aria-label="器械布局">
          {Array.from({length:rows*PERSONAL_GYM_COLUMNS},(_,index)=>{
            const x=index%PERSONAL_GYM_COLUMNS,y=Math.floor(index/PERSONAL_GYM_COLUMNS)
            const tile=map.stations.find(s=>s.x===x&&s.y===y)
            if(!tile&&!arranging)return <div key={index} className="personal-gym-cell is-placeholder" aria-hidden="true"/>
            return <button key={index} type="button" data-gym-cell={index} className={'personal-gym-cell'+(tile?'':' is-empty')+(tile?.id===selected?' is-selected':'')+(dragTarget===index?' is-drop-target':'')} aria-pressed={arranging?tile?.id===selected:undefined}
              aria-label={tile?tile.label:'位置 '+(index+1)} onClick={()=>clickCell(tile,x,y)}
              onPointerDown={e=>dragStart(e,tile)} onPointerMove={dragMove} onPointerUp={e=>dragEnd(e)} onPointerCancel={e=>dragEnd(e,true)} onLostPointerCapture={e=>dragEnd(e,true)}>
              {tile?tile.label:'＋'}
            </button>
          })}
        </div>
        {!arranging&&canAdd&&<button type="button" className="btn btn-ghost" onClick={showAdd}>＋ 添加器械</button>}
      </section>}
      {adding&&<StationPicker key={pickerNonce} open={layers.isOpen(ADD_LAYER)} candidates={candidates} available={PERSONAL_GYM_LIMIT-map.stations.length} onClose={finishAdd} onSave={add} error={error}/>}
      {renaming&&<Sheet open={layers.isOpen(RENAME_LAYER)} onClose={()=>layers.close(RENAME_LAYER)} label="器械改名" className="personal-gym-sheet">
        <header className="sheet-head"><h2 className="t-head">器械改名</h2><button type="button" className="icon-btn" onClick={()=>layers.close(RENAME_LAYER)} aria-label="关闭"><Icon name="close" size={18}/></button></header>
        <form onSubmit={saveName} className="personal-gym-rename">
          <div className="sheet-body stack">
            <input className="input" aria-label="器械名称" value={label} maxLength={40} onChange={e=>setLabel(e.target.value)}/>
            {active?.loadContext.startsWith('machine:')&&<p className="t-sub">旧记录不变，新记组使用新名称。</p>}
            {error&&<p role="alert" className="t-sub personal-gym-error">{error}</p>}
          </div>
          <footer className="sheet-foot"><button type="submit" className="btn btn-primary" disabled={!label.trim()}>保存</button></footer>
        </form>
      </Sheet>}
      {error&&!adding&&!renaming&&<p role="alert" className="t-sub personal-gym-error">{error}</p>}
    </div>
  )
}
