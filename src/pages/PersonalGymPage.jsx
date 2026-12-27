import { useMemo, useState } from 'react'
import { useStore } from '../state/StoreContext.jsx'
import Icon from '../components/Icon.jsx'
import {describeSet} from '../core/movements.js'
import {
  PERSONAL_GYM_COLUMNS, PERSONAL_GYM_ROWS, PERSONAL_GYM_LIMIT,
  personalGymMapFor, personalGymCandidates, addPersonalStation,
  movePersonalStation, removePersonalStation, updatePersonalGymMap, personalStationContext,
} from '../core/personalGymMap.js'
import '../ux-personal-gym.css'

export default function PersonalGymPage({day,pick,onCancelPick,onReturnToTraining,onStartPersonalSet,onHideMap}){
  const {document,profile,commit}=useStore()
  const [adding,setAdding]=useState(false)
  const [arranging,setArranging]=useState(false)
  const [selected,setSelected]=useState('')
  const [naming,setNaming]=useState(null)
  const [label,setLabel]=useState('')
  const [query,setQuery]=useState('')
  const [error,setError]=useState('')
  const map=personalGymMapFor(profile)
  const candidates=useMemo(()=>personalGymCandidates(document,profile.id,day),[document,profile.id,day])
  const visible=candidates.filter(c=>!query.trim()||[c.name,c.label].some(name=>name.toLowerCase().includes(query.trim().toLowerCase())))
  const active=map.stations.find(s=>s.id===selected)
  const rows=Math.min(PERSONAL_GYM_ROWS,Math.max(3,Math.max(-1,...map.stations.map(s=>s.y))+2))
  const finishAdd=()=>{setAdding(false);setNaming(null);setLabel('');setQuery('');setError('')}
  const persist=next=>{
    if(!next){setError('请换个名称或位置再试。');return false}
    const nextDocument=updatePersonalGymMap(document,profile.id,next)
    if(!nextDocument)return false
    setError('')
    return commit(nextDocument,{expectedDocument:document,onError:setError})
  }
  const add=candidate=>{
    if(candidate.needsLabel){
      setNaming(candidate);setLabel(candidate.label);setError('')
      return
    }
    if(persist(addPersonalStation(map,candidate)))finishAdd()
  }
  const addNamed=e=>{
    e.preventDefault()
    if(!naming)return
    if(persist(addPersonalStation(map,naming,{label:label.trim()})))finishAdd()
  }
  const toggleArrange=()=>{
    if(arranging){setSelected('');setArranging(false)}else{finishAdd();setArranging(true)}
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
  if(pick)return <div className="page-inner"><section className="card stack"><p className="t-body">从训练页选择动作即可记录。</p><button type="button" className="btn btn-primary" onClick={onCancelPick}>返回训练</button></section></div>
  const canAdd=map.stations.length<PERSONAL_GYM_LIMIT&&candidates.length>0
  return (
    <div className="page-inner stack personal-gym" data-personal-gym>
      <div className="personal-gym-heading"><h2 className="t-head">我的健身房</h2>
        {map.stations.length>0&&<button type="button" className="text-btn" onClick={toggleArrange}>{arranging?'完成':'调整位置'}</button>}
      </div>
      {!map.stations.length&&!adding&&<section className="card stack personal-gym-empty">
        <Icon name="pin" size={38}/>
        <h3 className="t-head">这里还没有器械</h3>
        <p className="t-sub">练过的器械，可以慢慢加进来。</p>
        <button type="button" className="btn btn-primary" onClick={()=>canAdd?setAdding(true):onReturnToTraining?.()}>{canAdd?'添加器械':'开始训练'}</button>
      </section>}
      {map.stations.length>0&&<section className="card stack personal-gym-card">
        {arranging&&<div className="row personal-gym-controls"><p className="t-sub">{active?'选个新位置':'点选要移动的器械'}</p>
          {!active&&onHideMap&&<button type="button" className="text-btn" onClick={onHideMap}>收起地图</button>}
          {active&&<button type="button" className="text-btn is-danger" onClick={()=>{if(persist(removePersonalStation(map,active.id)))setSelected('')}}>移除</button>}
        </div>}
        <div className="personal-gym-grid" aria-label="器械布局">
          {Array.from({length:rows*PERSONAL_GYM_COLUMNS},(_,index)=>{
            const x=index%PERSONAL_GYM_COLUMNS,y=Math.floor(index/PERSONAL_GYM_COLUMNS)
            const tile=map.stations.find(s=>s.x===x&&s.y===y)
            if(!tile&&!arranging)return <div key={index} className="personal-gym-cell is-empty" aria-hidden="true"/>
            return <button key={index} type="button" data-gym-cell={index} className={'personal-gym-cell'+(tile?'':' is-empty')+(tile?.id===selected?' is-selected':'')} aria-pressed={arranging?tile?.id===selected:undefined}
              aria-label={tile?tile.label:'位置 '+(index+1)} onClick={()=>clickCell(tile,x,y)}>
              {tile?tile.label:'＋'}
            </button>
          })}
        </div>
        {!arranging&&canAdd&&<button type="button" className="btn btn-ghost" onClick={()=>setAdding(true)}>＋ 添加器械</button>}
      </section>}
      {adding&&<section className="card stack personal-gym-add">
        <div className="personal-gym-heading"><h3 className="t-head">{naming?'器械名称':'练过的器械'}</h3><button type="button" className="text-btn" onClick={naming?()=>{setNaming(null);setError('')}:finishAdd}>{naming?'返回':'完成'}</button></div>
        {naming?<form className="stack" onSubmit={addNamed}>
          {naming.reference&&<p className="t-sub">未标器械的记录：{naming.reference.day} · {describeSet(naming.reference,{explicitTotal:true})}{naming.reference.uncertain?' · 待确认':''}</p>}
          <p className="t-sub">旧记录保留原样，下一组起使用此名称。</p>
          <input aria-label="器械名称" className="input" value={label} maxLength={40} onChange={e=>setLabel(e.target.value)} placeholder="给这台器械起个名字"/>
          <button type="submit" className="btn btn-primary" disabled={!label.trim()}>添加</button>
        </form>:<>
          {candidates.length>8&&<input type="search" aria-label="搜索练过的器械" className="input" value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索器械"/>}
          <div className="list-group personal-gym-choices">
            {visible.map(c=><button type="button" className="list-row" key={c.key} onClick={()=>add(c)} aria-label={'添加 '+c.label+' '+c.name}>
              <span className="list-main"><span className="list-title">{c.label}</span>{c.label!==c.name&&<span className="t-sub">{c.name}</span>}</span>
              <span aria-hidden="true" className="personal-gym-plus">＋</span>
            </button>)}
          </div>
          {visible.length===0&&<p className="t-sub">没有找到器械。</p>}
        </>}
      </section>}
      {error&&<p role="alert" className="t-sub personal-gym-error">{error}</p>}
    </div>
  )
}
