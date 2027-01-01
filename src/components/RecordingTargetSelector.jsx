import Icon from './Icon.jsx'
import { Sheet } from './Sheet.jsx'
export default function RecordingTargetSelector({targets,currentId,onSelect,onClose,open}){
 return <Sheet open={open} onClose={onClose} label="给谁记">
  <header className="sheet-head"><h2 className="t-head">给谁记</h2><button type="button" className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="close" size={18}/></button></header>
  <div className="sheet-body stack"><p className="t-sub">只切换记录对象，登录账号不变。</p>
   <ul className="list-group">{targets.map(t=><li key={t.id}><button className="list-row" type="button" aria-current={currentId===t.id?'true':undefined} onClick={()=>onSelect(t.id)}>
    <span className="avatar" aria-hidden="true">{[...t.label][0]}</span><span className="list-main"><span className="list-title">{t.label}</span>{(!t.own || !['自己','本人'].includes(t.label)) && <span className="t-sub">{t.own?'本人':'已授权代记'}</span>}</span>{currentId===t.id&&<Icon name="check" size={18}/>}
   </button></li>)}</ul>
  </div>
 </Sheet>
}
