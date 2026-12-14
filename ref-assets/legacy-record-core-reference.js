(() => {
  function validDate(value) {
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
    const [y,m,d]=value.split('-').map(Number);
    return y>=1000&&m>=1&&m<=12&&d>=1&&d<=[31,y%4===0&&(y%100!==0||y%400===0)?29:28,31,30,31,30,31,31,30,31,30,31][m-1];
  }
  function context(actorId,localDate,mode,exerciseId,equipmentId,editingSetId=null,editingRevision=null){
    return Object.freeze({actorId,localDate,mode,exerciseId,equipmentId,editingSetId,editingRevision});
  }
  function draftKey(c){return c?JSON.stringify([c.actorId,c.localDate,c.exerciseId,c.equipmentId,c.editingSetId]):'';}
  function recordError(c,set,today,{weighted,editing}){
    if(!c||!c.actorId||!c.exerciseId||!validDate(c.localDate)||!validDate(today)||c.localDate>today)return '训练上下文或日期无效，请重新打开动作。';
    if((c.mode==='normal'&&c.localDate!==today)||(c.mode==='backfill'&&c.localDate>=today)||!['normal','backfill'].includes(c.mode))return '训练日期已变更，请重新确认。';
    if(set.profileId!==c.actorId||set.day!==c.localDate||set.movementId!==c.exerciseId||set.equipmentId!==c.equipmentId)return '记录归属发生变化，请重新打开动作。';
    if(weighted&&set.weight===null&&!editing)return '请填写本组实际重量。';
    if(set.weight!==null&&(!Number.isFinite(set.weight)||set.weight<0||set.weight>2000))return '请核对重量。';
    if(set.reps===null&&!editing)return '请填写实际次数或持续时间。';
    if(set.reps!==null&&(!Number.isInteger(set.reps)||set.reps<1||set.reps>999))return '请核对次数或持续时间。';
    if(set.rir!=null&&(!Number.isInteger(set.rir)||set.rir<0||set.rir>10))return '请核对剩余次数。';
    return '';
  }
  function setOperation(set,deleted=false){return deleted?{kind:'set',item_id:set.id,deleted:true}:{kind:'set',item_id:set.id,deleted:false,payload:set};}
  function writeSet(next,set,old){
    if(old){const index=next.sets.findIndex(x=>x.id===old.id&&x.updatedAt===old.updatedAt);if(index<0)return false;next.sets[index]={...next.sets[index],...set};}
    else{if(next.sets.some(x=>x.id===set.id))return false;next.sets.push(set);}
    return true;
  }
  // Inputs must already be scoped to the exact person, exercise, equipment and weight semantics.
  // Session ordering follows the same record order as the current training list.
  function setReference(current,history){
    const day=history.reduce((latest,set)=>set.day>latest?set.day:latest,'');
    const rows=day?history.filter(set=>set.day===day):[];
    const ordinal=current.length+1;
    return {ordinal,previous:current.at(-1)??null,day,rows,aligned:rows[ordinal-1]??null};
  }
  // Local venue catalogue is optional metadata; set.equipmentId retains its stable identity.
  const ACCOUNT_SCOPE_PREFIX='easy-pro-account-scope:';
  const localToken=v=>typeof v==='string'&&/^[a-z0-9-]{8,80}$/.test(v);
  function venueEquipment(id){
    const m=typeof id==='string'&&/^venue:([a-z0-9-]{8,80}):([a-z0-9-]{8,80}|unknown)$/.exec(id);
    return m?{venue:m[1],equipment:m[2],known:m[2]!=='unknown'}:null;
  }
  function venuePreference(parts,value){
    if(!Array.isArray(parts)||!value||typeof value!=='object'||Array.isArray(value))return null;
    const name=typeof value.name==='string'?value.name.trim():'';
    if(!name||name.length>32)return null;
    if(parts[0]==='venue-v1'&&parts.length===2&&localToken(parts[1]))return {name};
    const parsed=venueEquipment(parts[1]);
    if(parts[0]==='venue-equipment-v1'&&parts.length===2&&parsed?.known&&typeof value.moveId==='string'&&value.moveId.length>0&&value.moveId.length<=160)return {name,moveId:value.moveId};
    return null;
  }
  // Other sports have no equipment ID, but still require immutable identity/date
  // and an exact edit revision. The six-part tagged key cannot collide with strength drafts.
  function sportContext(profileId,day,mode,formKey='',editingId=null,editingRevision=null){
    return Object.freeze({profileId,day,mode,formKey,editingId,editingRevision});
  }
  function sportDraftKey(c){return c?JSON.stringify([c.profileId,c.day,'sport-v1',c.formKey,c.editingId,c.editingRevision]):'';}
  function sportContextError(c,profileId,day,today){
    if(!c||!c.profileId||c.profileId!==profileId||c.day!==day||!validDate(c.day)||!validDate(today))return '训练人或日期已变更，请重新打开其它运动。';
    if(!((c.mode==='normal'&&c.day===today)||(c.mode==='backfill'&&c.day<today)))return '训练日期已变更，请重新确认。';
    return '';
  }
  function writeSport(next,entry,c){
    if(!c||entry.profileId!==c.profileId||entry.day!==c.day)return false;
    const index=next.sports.findIndex(x=>x.id===entry.id);
    if(c.editingId!==null){
      if(entry.id!==c.editingId||index<0)return false;
      const old=next.sports[index];
      if(old.profileId!==c.profileId||old.day!==c.day||(old.updatedAt??null)!==c.editingRevision)return false;
      next.sports[index]={...old,...entry};
    }else{
      if(index>=0)return false;
      next.sports.push(entry);
    }
    return true;
  }
  function readDraftRows(rows){return new Map(Array.isArray(rows)?rows.filter(x=>Array.isArray(x)&&typeof x[0]==='string'&&x[1]&&typeof x[1]==='object'):[]);}
  function trainingProgress(sets,sports,bodyLogged,weighted,canonical=id=>id){
    const allSets=sets.map(s=>({id:s.id,movementId:canonical(s.movementId),reps:s.reps,weight:s.weight,mode:s.mode,setType:s.setType}));
    return {allSets,validSets:allSets.filter(s=>['total','plates','dumbbell','assisted','bar','body'].includes(s.mode)&&Number.isInteger(s.reps)&&s.reps>0&&s.reps<=999&&(!weighted(s.mode)||(Number.isFinite(s.weight)&&s.weight>=0&&s.weight<=2000))),setCount:allSets.length,
      formalCount:allSets.filter(s=>s.setType==='work').length,warmupCount:allSets.filter(s=>s.setType==='warmup').length,unknownCount:allSets.filter(s=>!['work','warmup'].includes(s.setType)).length,
      moveCount:new Set(allSets.map(s=>s.movementId)).size,sportNames:sports.map(s=>s.sportName),bodyLogged:Boolean(bodyLogged)};
  }
  function navigationModel({pane='log',view='journal',recording=false}={}){
    const visible=view==='journal',activeRecording=visible&&pane==='log'&&Boolean(recording);
    const training=visible&&['log','plan'].includes(pane),recovery=visible&&pane==='recovery';
    const primary=training?'training':recovery?'recovery':visible?'data':'map';
    const title=activeRecording?'训练中':visible?({log:'训练',plan:'训练',data:'数据',history:'训练历史',measurements:'身体数据',health:'健康数据',recovery:'恢复'}[pane]||'训练'):'器械地图';
    return {visible,recording:activeRecording,training,primary,title,back:!visible};
  }
  const macroIds=['energy','protein','carb','fat'];
  const known=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
  const rounded=n=>Math.round(n*10)/10;
  function mealProjection(items){
    const sums=Object.fromEntries(macroIds.map(id=>[id,0])),missing=Object.fromEntries(macroIds.map(id=>[id,0]));
    for(const meal of items){
      const amount=meal.unit==='100g'?meal.quantity/100:meal.quantity;
      for(const id of macroIds){const v=meal.base?.[id];if(known(v)&&known(amount))sums[id]+=v*amount;else missing[id]++;}
    }
    return Object.fromEntries(macroIds.map(id=>[id,{known:rounded(sums[id]),missing:missing[id],total:missing[id]?null:rounded(sums[id])}]));
  }
  // Preserve explicit manual amounts separately from incomplete meal totals.
  function mealChange(row,list){
    const previous=row?.meals||[],before=mealProjection(previous),after=mealProjection(list),values={...(row?.values||{})},remainder={...(row?.nutritionRemainder||{})},override={...(row?.nutritionOverride||{})};
    for(const id of macroIds){
      const saved=values[id],b=before[id],a=after[id];
      if(!known(remainder[id])&&!known(override[id])&&known(saved)){
        if(b.missing)override[id]=saved;
        else if(!previous.length||saved>b.known+.11)remainder[id]=rounded(Math.max(0,saved-b.known));
        else if(saved+.11<b.known)throw Error('原营养汇总低于已知餐食，请先核对。');
      }
      if(known(override[id])){
        if(override[id]+.11<a.known)throw Error('已知餐食超过手动总量，请先核对手动汇总。');
        values[id]=override[id];
      }else if(!a.missing&&(list.length||known(remainder[id])))values[id]=rounded(a.known+(known(remainder[id])?remainder[id]:0));
      else delete values[id];
    }
    return {values,nutritionRemainder:remainder,nutritionOverride:override};
  }
  function manualNutrition(row,values){
    const list=row?.meals||[],projection=mealProjection(list),remainder={},override={};
    for(const id of macroIds){
      const v=values[id],p=projection[id];
      if(known(v)){
        if(v+.11<p.known)throw Error('当天总量不能低于已知餐食。');
        if(p.missing)override[id]=v;
        else remainder[id]=rounded(Math.max(0,v-p.known));
      }else if(list.length&&!p.missing)values[id]=p.total;
      else if(p.missing&&known(row?.nutritionRemainder?.[id]))remainder[id]=row.nutritionRemainder[id];
    }
    return {nutritionRemainder:remainder,nutritionOverride:override};
  }
  // The frozen date context and expected field revision are checked after asynchronous UI.
  function sameContext(a,b){return JSON.stringify(a)===JSON.stringify(b);}
  function isPlanVersion(p){return Boolean(p?.version&&validDate(p.version.from)&&p.version.days&&p.id==='plan:'+p.profileId+':revision:'+p.version.from);}
  function planEntryType(p){return isPlanVersion(p)?'planVersion':p.entryType==='planDay'||p.weekday!=null?'planDay':'plan';}
  // A failed queue read is not an empty queue; let existing sync report the error.
  function shouldSyncPassively({visible,online,inFlight,pending,now,nextSyncAt,lastSyncSuccess,minInterval}){
    if(!visible||!online||inFlight||now<nextSyncAt)return false;
    return pending!==0||!lastSyncSuccess||now-lastSyncSuccess>=minInterval;
  }
  // One evidence predicate shared by live feedback and retrospective statistics.
  function growthEligible(s,{timed=false}={}){
    return Boolean(s?.profileId&&s.movementId&&venueEquipment(s.equipmentId)?.known!==false&&(s.equipmentId||(timed&&s.mode==='body'))&&s.setType!=='warmup'&&!/估计|待确认|待核|重量待补/.test(s.note||'')&&Number.isInteger(s.reps)&&s.reps>0&&s.reps<=999&&(timed||(['total','plates','dumbbell','assisted'].includes(s.mode)&&Number.isFinite(s.weight)&&s.weight>=0)));
  }
  function growthKey(s,canonical=id=>id){return JSON.stringify([s.profileId,canonical(s.movementId),s.equipmentId||null,s.mode,Boolean(s.perSide)]);}
  function growthDimensions(s,timed=false){
    if(timed)return [{type:'duration',metric:'reps',basis:null,unit:' 秒',lower:false}];
    const lower=s.mode==='assisted',unit=s.mode==='plates'?' kg/侧':s.mode==='dumbbell'?' kg/只':' kg';
    return [{type:lower?'assistance':'weight',metric:'weight',basis:s.reps,unit,lower},{type:'reps',metric:'reps',basis:s.weight,unit:' 次',lower:false}];
  }
  function growthBetter(d,x,y){return d.lower?x<y:x>y;}
  function describeGrowth(d,from,to){
    const delta=Math.round(Math.abs(to-from)*100)/100;
    return {from,to,delta,type:d.type,unit:d.unit,basis:d.basis,message:(d.type==='assistance'?'新纪录 · 助力 −':d.type==='duration'?'新纪录 · 时长 +':d.type==='reps'?'新纪录 · 同重量次数 +':'新纪录 · 同次数重量 +')+delta+d.unit};
  }
  function growthDelta(set,history,canonical=id=>id,timed=false){
    if(!growthEligible(set,{timed}))return null;
    const key=growthKey(set,canonical),rows=history.filter(s=>s.id!==set.id&&s.day<=set.day&&growthEligible(s,{timed})&&growthKey(s,canonical)===key);
    for(const d of growthDimensions(set,timed)){
      const same=s=>d.type==='duration'||(d.metric==='weight'?s.reps:s.weight)===d.basis;
      const a=rows.filter(same);if(!a.some(s=>s.day<set.day))continue;
      const prior=a.reduce((v,s)=>growthBetter(d,s[d.metric],v)?s[d.metric]:v,a[0][d.metric]);
      if(growthBetter(d,set[d.metric],prior)){const result=describeGrowth(d,prior,set[d.metric]);if(result.delta>0)return result;}
    }
    return null;
  }
  // Daily best per comparable dimension, with a real earlier-day baseline.
  // Derived on demand: edits/deletes immediately change summaries, never award counters.
  function growthSummary(rows,{start,end,canonical=id=>id,isTimed=()=>false}={}){
    const groups=new Map(),unique=new Map();
    for(const s of rows){const timed=isTimed(s);if(!s.day||s.day>end||!growthEligible(s,{timed}))continue;const group=growthKey(s,canonical);
      for(const d of growthDimensions(s,timed)){const k=JSON.stringify([group,d.type,d.basis]);let g=groups.get(k);if(!g){g={group,d,days:new Map()};groups.set(k,g);}
        const prior=g.days.get(s.day);if(!prior||growthBetter(d,s[d.metric],prior[d.metric]))g.days.set(s.day,s);
      }
    }
    for(const {group,d,days} of groups.values()){
      let best=null,from=null,latest=null;for(const [,s] of [...days].sort((a,b)=>a[0].localeCompare(b[0]))){const v=s[d.metric];if(best===null){best=v;continue;}if(!growthBetter(d,v,best))continue;if(s.day>=start){if(from===null)from=best;latest=s;}best=v;}
      if(!latest||from===null)continue;const result={...describeGrowth(d,from,latest[d.metric]),set:latest};if(!result.delta)continue;
      const k=JSON.stringify([group,d.type]),old=unique.get(k);if(!old||result.delta>old.delta||(result.delta===old.delta&&result.set.day>old.set.day))unique.set(k,result);
    }
    return [...unique.values()].sort((a,b)=>b.set.day.localeCompare(a.set.day)||a.type.localeCompare(b.type));
  }
  // Presentation-only milestones; never changes records or targets.
  function delightMilestones(set,history,before,after,canonical=id=>id,timed=false){
    const out=[],key=kind=>JSON.stringify([set.profileId,set.day,kind]);
    if(after?.complete&&!before?.complete)out.push({kind:'day',key:key('day'),message:'今日计划已完成'});
    const d=growthDelta(set,history,canonical,timed);
    if(d)out.push({kind:'record',key:key(JSON.stringify(['record',canonical(set.movementId),set.equipmentId,set.mode,set.weight,set.reps,Boolean(set.perSide)])),message:d.message});
    const prior=before?.moves||[];
    for(const [i,x] of (after?.moves||[]).entries())if(x.complete&&!prior[i]?.complete&&x.target!==null&&(canonical(x.move.id)===canonical(set.movementId)||(x.move.altId&&canonical(x.move.altId)===canonical(set.movementId))))out.push({kind:'move',key:key('move:'+canonical(x.move.id)),message:'动作完成 · '+x.done+'/'+x.target+' 组'});
    return out;
  }
  function equipmentRelation(ctx,item,moveId){
    if(!ctx||!item||item.category==='收纳')return 'unrelated';
    const ids=Array.isArray(item.moves)?item.moves:[];
    const allowed=moveId?[moveId].filter(id=>ids.includes(id)):ids;
    if(allowed.includes(ctx.moveId))return item.id===ctx.id?'current':'same';
    if(allowed.some(id=>Array.isArray(ctx.alternatives)&&ctx.alternatives.includes(id)))return 'alternative';
    return 'unrelated';
  }
  const storageRegistry=Object.freeze({
    training:'gym-map-training-v1',
    measurements:'gym-map-measurements-v1',
    measurementsLegacyBackup:'gym-map-measurements-legacy-backup-v2',
    measurementsMigrated:'gym-map-measurements-migrated-v1',
    health:'gym-map-health-local-v1',
    healthPrefix:'gym-map-health-local-v1:',
    selectedTrainee:'gym-map-selected-trainee',
    syncQueue:'gym-map-sync-queue-v1',
    syncSeq:'gym-map-sync-seq-v1',
    syncConnected:'gym-map-sync-connected-v1',
    trainingDrafts:'easy-pro-training-drafts-v1',
    measureDrafts:'easy-pro-measure-drafts-v1',
    healthDrafts:'easy-pro-health-drafts-v1',
    convenience:'easy-pro-convenience-v1',
    theme:'easy-pro-theme',
    measureMetric:'easy-pro-measure-metric-v1',
    haptic:'easy-pro-haptic',
    delight:'easy-pro-delight',
    backupKeys:Object.freeze([
      'gym-map-training-v1',
      'gym-map-measurements-v1',
      'gym-map-measurements-legacy-backup-v2',
      'gym-map-measurements-migrated-v1',
      'gym-map-health-local-v1',
      'gym-map-selected-trainee',
      'gym-map-sync-queue-v1',
      'gym-map-sync-seq-v1',
      'gym-map-sync-connected-v1',
      'easy-pro-training-drafts-v1',
      'easy-pro-measure-drafts-v1',
      'easy-pro-health-drafts-v1',
      'easy-pro-convenience-v1',
      'easy-pro-theme',
      'easy-pro-measure-metric-v1',
      'easy-pro-haptic',
      'easy-pro-delight',
    ]),
  });
  function sportOperation(sport,deleted=false){const itemId=sport.id?.startsWith('sport:')?sport.id:`sport:${sport.id}`;return deleted?{kind:'activity',item_id:itemId,deleted:true}:{kind:'activity',item_id:itemId,deleted:false,payload:{...sport,entryType:'sport'}};}
  function bodyOperation(stat,deleted=false){const itemId=`body:${stat.profileId}:${stat.day}`;return deleted?{kind:'activity',item_id:itemId,deleted:true}:{kind:'activity',item_id:itemId,deleted:false,payload:{...stat,entryType:'body'}};}
  const bodyMetricKeys=['weight','bodyFat','skeletalMuscle','chest','waist','hips','muscleMass','fatMass'];
  function bodyMetricValue(raw){
    if(typeof raw!=='number'&&(typeof raw!=='string'||!raw.trim()))return null;
    const value=Number(raw);
    return Number.isFinite(value)&&value>0?value:null;
  }
  // One newest valid record per metric. Device rows must already be authorized for this person.
  function latestBodyMetrics(manualRecords,deviceRecords,profileId,localDate){
    if(!profileId)return {};
    const latest={};
    for(const record of manualRecords){
      if(record?.profileId!==profileId||!validDate(record.day))continue;
      for(const key of bodyMetricKeys){
        const value=bodyMetricValue(record[key]);
        if(value!==null&&(!latest[key]||record.day>latest[key].day))
          latest[key]={value,day:record.day,source:'manual'};
      }
    }
    for(const record of deviceRecords){
      const measuredAt=record?.measuredAt;
      if(typeof measuredAt!=='string'||!validDate(measuredAt.slice(0,10)))continue;
      const time=Date.parse(measuredAt);
      if(!Number.isFinite(time))continue;
      // The recorded day is the date of the stored timestamp in its own offset.
      // Re-deriving it in the viewer's timezone would let two devices attribute
      // the same measurement to different days.
      const day=measuredAt.slice(0,10);
      for(const key of bodyMetricKeys){
        const value=bodyMetricValue(record[key==='bodyFat'?'bodyFatPct':key]);
        const previous=latest[key];
        if(value!==null&&(!previous||day>previous.day||
          (day===previous.day&&previous.source==='device'&&time>Date.parse(previous.measuredAt))))
          latest[key]={value,day,source:'device',measuredAt,deviceSource:record.source??null,deviceId:record.device??null};
      }
    }
    return latest;
  }
  // Credentials must never leave the device, in any scope.
  const CREDENTIAL_KEY=/token|password|secret|credential|session|auth|sync_code/i;
  // A restored training store must be a schema-1 record, never a foreign or truncated
  // structure that would break the reader after the next load.
  const TRAINING_ARRAYS=['profiles','movements','sets','activities','sports','bodyStats','plans','correctionBackups'];
  function validTrainingPayload(value){
    if(!value||typeof value!=='object'||Array.isArray(value))return false;
    if(value._schemaVersion!==undefined&&value._schemaVersion!==1)return false;
    for(const field of TRAINING_ARRAYS)if(value[field]!==undefined&&!Array.isArray(value[field]))return false;
    return true;
  }
  function emptyTrainingPayload(value){
    return TRAINING_ARRAYS.every(field=>!Array.isArray(value[field])||value[field].length===0);
  }
  const UUID_OWNER=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const validOwner=v=>typeof v==='string'&&UUID_OWNER.test(v)?v.toLowerCase():null;
  // Only registry keys and the health prefix are exportable logical names.
  function allowedLogical(logical,allowed){
    return Boolean(logical)&&!CREDENTIAL_KEY.test(logical)&&(allowed.has(logical)||logical.startsWith(storageRegistry.healthPrefix));
  }
  // An account backup may contain only the current verified owner's data. Keys of
  // any other owner, unknown logical names and credential-bearing keys are refused.
  // Device-level preferences are the only non-account keys an account backup may carry.
  const DEVICE_PREFERENCE_KEYS=new Set(['easy-pro-theme','easy-pro-haptic','easy-pro-delight']);
  function collectDeviceBackup(storage,appVersion,owner=null){
    const allowed=new Set(storageRegistry.backupKeys),values={};
    const scopeOwner=validOwner(owner),prefix=scopeOwner?ACCOUNT_SCOPE_PREFIX+scopeOwner+':':null;
    for(let i=0;i<storage.length;i++){
      const k=storage.key(i);
      if(!k)continue;
      if(scopeOwner){
        // Account mode: only this owner's scoped data plus device preferences.
        // Legacy shared private data must never be mixed in.
        if(DEVICE_PREFERENCE_KEYS.has(k)){values[k]=storage.getItem(k);continue;}
        if(!k.startsWith(prefix))continue;
        const logical=k.slice(prefix.length);
        if(!allowedLogical(logical,allowed))continue;
        values[k]=storage.getItem(k);
        continue;
      }
      // Feature off: unchanged legacy behaviour.
      if(allowed.has(k)||k.startsWith(storageRegistry.healthPrefix)){if(!CREDENTIAL_KEY.test(k))values[k]=storage.getItem(k);}
    }
    return JSON.stringify({format:'easy-pro-device-backup',version:1,appVersion,owner:scopeOwner,createdAt:new Date().toISOString(),values},null,2);
  }
  function planDeviceRestore(text,getLocal,owner=null){
    const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v),own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
    const safeKey=k=>typeof k==='string'&&k.length<=300&&!['__proto__','constructor','prototype'].includes(k);
    const readJson=k=>{const raw=getLocal(k);return raw===null||raw===undefined?null:JSON.parse(raw);};
    const healthKey=storageRegistry.health,key=storageRegistry.convenience;
    const weightModes=new Set(['total','plates','dumbbell','assisted','bar','body']),metricKeys=new Set(['weight','bodyFat','skeletalMuscle','chest','waist','hips']);
    if(typeof text!=='string'||text.length>12000000)throw Error('备份过大或格式不正确');
    const b=JSON.parse(text);
    if(!object(b)||b.format!=='easy-pro-device-backup'||b.version!==1||!object(b.values))throw Error('不是受支持的 Easy Pro 备份');
    const values=b.values,changes=new Map();let skipped=0,healthCount=0,settingsCount=0,draftCount=0;
    // The owner must come from the verified caller. Falling back to the backup's own
    // claim would let any account-scoped backup restore itself.
    const callerOwner=validOwner(owner),allowedKeys=new Set(storageRegistry.backupKeys);
    if(b.owner!==undefined&&validOwner(b.owner)!==callerOwner)throw Error('备份属于另一账户，不能恢复');
    for(const k of Object.keys(values)){
      if(!k.startsWith(ACCOUNT_SCOPE_PREFIX))continue;
      const rest=k.slice(ACCOUNT_SCOPE_PREFIX.length),split=rest.indexOf(':');
      if(split<1)throw Error('备份字段格式有误');
      const keyOwner=validOwner(rest.slice(0,split)),logical=rest.slice(split+1);
      // Without a verified caller owner, account-scoped data must never be restored.
      if(!callerOwner||!keyOwner||keyOwner!==callerOwner)throw Error('备份属于另一账户，不能恢复');
      if(!allowedLogical(logical,allowedKeys))throw Error('备份字段格式有误');
    }
    if(callerOwner){
      // Account mode: restore only this owner's scoped keys and device preferences,
      // never overwriting an existing local value. A restore must never replay a
      // sync queue or a stale cloud sequence: those keys are dropped, and the
      // durable outbox inside the training record is stripped as well.
      const syncKeys=new Set([storageRegistry.syncQueue,storageRegistry.syncSeq,storageRegistry.syncConnected]);
      let restored=0;
      for(const [k,raw] of Object.entries(values)){
        if(typeof raw!=='string')throw Error('备份字段格式有误');
        if(DEVICE_PREFERENCE_KEYS.has(k)){
          const existing=getLocal(k);
          if(existing!==null&&existing!==undefined){skipped++;continue;}
          changes.set(k,raw);restored++;continue;
        }
        if(!k.startsWith(ACCOUNT_SCOPE_PREFIX))continue;
        const logical=k.slice(ACCOUNT_SCOPE_PREFIX.length).split(':').slice(1).join(':');
        if(syncKeys.has(logical)){skipped++;continue;}
        let value=raw;
        if(logical===storageRegistry.training){
          let parsed;try{parsed=JSON.parse(raw);}catch{throw Error('训练备份格式有误');}
          if(!validTrainingPayload(parsed))throw Error('训练备份格式不兼容');
          delete parsed._syncOutbox;
          value=JSON.stringify(parsed);
        }
        const existing=getLocal(k);
        if(existing!==null&&existing!==undefined){
          // An account scope that exists but holds no record at all is an empty shell
          // created by signing in; the backup is then the only copy and may fill it.
          // Anything that already holds data is never overwritten.
          if(logical!==storageRegistry.training){skipped++;continue;}
          let local=null;try{local=JSON.parse(existing);}catch{skipped++;continue;}
          if(!validTrainingPayload(local)||!emptyTrainingPayload(local)){skipped++;continue;}
        }
        changes.set(k,value);restored++;
      }
      // The preview must describe what the backup really holds, including the
      // operations that were never uploaded.
      let training=0,pending=0;
      for(const [k,raw] of Object.entries(values)){
        if(!k.startsWith(ACCOUNT_SCOPE_PREFIX)||typeof raw!=='string')continue;
        const logical=k.slice(ACCOUNT_SCOPE_PREFIX.length).split(':').slice(1).join(':');
        if(logical!==storageRegistry.training)continue;
        let parsed=null;try{parsed=JSON.parse(raw);}catch{continue;}
        if(!validTrainingPayload(parsed))continue;
        training=Array.isArray(parsed.sets)?parsed.sets.length:0;
        pending=parsed._syncOutbox&&typeof parsed._syncOutbox==='object'&&!Array.isArray(parsed._syncOutbox)?Object.keys(parsed._syncOutbox).length:0;
      }
      return {changes,healthCount:0,settingsCount:0,draftCount:0,skipped,training,pending,restored};
    }
    const incoming=k=>{const s=values[k];if(typeof s!=='string')throw Error('备份字段格式有误');return JSON.parse(s);};
    const addMissing=(k,v)=>{const existing=getLocal(k);if((existing!==null&&existing!==undefined)||changes.has(k)){skipped++;return false;}changes.set(k,JSON.stringify(v));return true;};
    const currentHealth=readJson(healthKey)??{};
    if(!object(currentHealth))throw Error('本机健康数据异常，已停止');
    function addHealth(kind,id,date,value){
      if(!safeKey(id)||!id||!['day','profile','library'].includes(kind)||value===null||!object(value)&&!Array.isArray(value)){skipped++;return;}
      if(kind==='day'&&!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return;
      const base=own(currentHealth,id)?currentHealth[id]:null;
      const hasLegacy=kind==='day'?object(base?.records)&&own(base.records,date):object(base)&&own(base,kind)&&base[kind]!=null;
      if(hasLegacy){skipped++;return;}
      const k=healthKey+':'+kind+':'+encodeURIComponent(id)+(kind==='day'?':'+date:'');
      if(addMissing(k,value))healthCount++;
    }
    const modern=new Set();
    for(const k of Object.keys(values)){
      if(!k.startsWith(healthKey+':'))continue;
      const [kind,encoded,date,...extra]=k.slice(healthKey.length+1).split(':');
      if(extra.length||!encoded||!['day','profile','library'].includes(kind)){skipped++;continue;}
      let id;try{id=decodeURIComponent(encoded);}catch{skipped++;continue;}
      modern.add(JSON.stringify([kind,id,date||'']));
      addHealth(kind,id,date,incoming(k));
    }
    if(own(values,healthKey)){
      const legacy=incoming(healthKey);if(!object(legacy))throw Error('旧健康备份格式有误');
      for(const [id,entry] of Object.entries(legacy)){if(!object(entry)||!safeKey(id)){skipped++;continue;}
        for(const kind of ['profile','library'])if(!modern.has(JSON.stringify([kind,id,''])))addHealth(kind,id,'',entry[kind]);
        if(object(entry.records))for(const [date,value] of Object.entries(entry.records))if(!modern.has(JSON.stringify(['day',id,date])))addHealth('day',id,date,value);
      }
    }
    if(own(values,key)){
      const source=incoming(key),current=readJson(key)??{};if(!object(source)||!object(current))throw Error('器械设置格式有误，已保留原数据');const merged={...current};
      let convenienceAdded=0;
      for(const [k,v] of Object.entries(source)){
        let parts;try{parts=JSON.parse(k);}catch{continue;}
        const venue=venuePreference(parts,v);if(venue){if(!own(current,k)){merged[k]=venue;settingsCount++;convenienceAdded++;}else skipped++;continue;}
        if(Array.isArray(parts)&&parts[0]==='weighing'&&parts.length===3&&parts.slice(1).every(safeKey)&&weightModes.has(v)){if(!own(current,k)){merged[k]=v;settingsCount++;convenienceAdded++;}else skipped++;continue;}
        if(Array.isArray(parts)&&parts[0]==='setup'&&parts.length===3&&parts.slice(1).every(safeKey)&&object(v)){if(own(current,k)){skipped++;continue;}merged[k]={seat:typeof v.seat==='string'?v.seat.slice(0,32):'',backrest:typeof v.backrest==='string'?v.backrest.slice(0,64):''};settingsCount++;convenienceAdded++;continue;}
        if(Array.isArray(parts)&&parts[0]==='water-capacity'&&parts.length===2&&parts[1]&&safeKey(parts[1])&&(v===null||(Number.isInteger(v)&&v>=1&&v<=2000))){if(v===null)continue;if(!own(current,k)){merged[k]=v;settingsCount++;convenienceAdded++;}else skipped++;continue;}
        if(Array.isArray(parts)&&parts[0]==='weight-step'&&parts.length===3&&parts[1]&&parts.slice(1).every(safeKey)&&weightModes.has(parts[2])&&(v===null||(typeof v==='number'&&Number.isFinite(v)&&v>=0.01&&v<=100))){if(v===null)continue;if(!own(current,k)){merged[k]=v;settingsCount++;convenienceAdded++;}else skipped++;continue;}
      }
      if(convenienceAdded)changes.set(key,JSON.stringify(merged));
    }
    const dk=storageRegistry.trainingDrafts;
    if(own(values,dk)){
      const source=incoming(dk),current=readJson(dk)??[];if(!Array.isArray(source)||!Array.isArray(current))throw Error('草稿格式有误');
      const merged=new Map(current);for(const row of source){if(!Array.isArray(row)||row.length!==2||!safeKey(row[0])||!object(row[1]))continue;if(merged.has(row[0])){skipped++;continue;}const d=row[1];let parts=null;try{parts=JSON.parse(row[0]);}catch{}const isSport=Array.isArray(parts)&&parts[2]==='sport-v1'&&parts.length===6;const fields=isSport?['sport-name','sport-duration','sport-intensity','sport-note']:['mode','weight','reps'];const limit=isSport?160:80;merged.set(row[0],Object.fromEntries(fields.filter(f=>typeof d[f]==='string'&&d[f].length<=limit).map(f=>[f,d[f]])));draftCount++;}
      if(draftCount)changes.set(dk,JSON.stringify([...merged]));
    }
    const md=storageRegistry.measureDrafts;
    if(own(values,md)){const source=incoming(md),current=readJson(md)??[];if(!Array.isArray(source)||!Array.isArray(current))throw Error('身体草稿格式有误');const merged=new Map(current);let added=0;for(const row of source){if(!Array.isArray(row)||row.length!==2||!safeKey(row[0])||!object(row[1])||!object(row[1].values)||JSON.stringify(row[1]).length>6000||merged.has(row[0]))continue;merged.set(row[0],row[1]);added++;}if(added){changes.set(md,JSON.stringify([...merged]));draftCount+=added;}}
    const hd=storageRegistry.healthDrafts;
    if(own(values,hd)){const source=incoming(hd),current=readJson(hd)??{},merged={...current};if(!object(source)||!object(current))throw Error('健康草稿格式有误');let added=0;for(const group of ['manual','food','profile','sleep']){const rows=source[group],present=current[group]??[];if(!Array.isArray(rows)||!Array.isArray(present))continue;const map=new Map(present);for(const row of rows){if(!Array.isArray(row)||row.length!==2||!safeKey(row[0])||!row[1]||typeof row[1]!=='object'||JSON.stringify(row[1]).length>6000)continue;if(map.has(row[0])){skipped++;continue;}if(map.size>=40){skipped++;continue;}map.set(row[0],row[1]);added++;}merged[group]=[...map];}if(added){changes.set(hd,JSON.stringify(merged));draftCount+=added;}}
    const mmk=storageRegistry.measureMetric;
    if(own(values,mmk)){const source=incoming(mmk),current=readJson(mmk)??{};if(!object(source)||!object(current))throw Error('指标偏好格式有误');const merged={...current};let added=0;for(const [id,val] of Object.entries(source)){if(!id||!safeKey(id)||!metricKeys.has(val))continue;if(own(current,id))skipped++;else{merged[id]=val;added++;settingsCount++;}}if(added)changes.set(mmk,JSON.stringify(merged));}
    if(own(values,storageRegistry.theme)&&['light','dark','system'].includes(values[storageRegistry.theme])){const cur=getLocal(storageRegistry.theme);if(cur===null||cur===undefined){changes.set(storageRegistry.theme,values[storageRegistry.theme]);settingsCount++;}else skipped++;}
    for(const pk of [storageRegistry.haptic,storageRegistry.delight])if(own(values,pk)&&['on','off'].includes(values[pk])){const cur=getLocal(pk);if(cur===null||cur===undefined){changes.set(pk,values[pk]);settingsCount++;}else skipped++;}
    // A device without any training store has no other copy: the backup may create it.
    // An existing store is never overwritten and stays evidence for manual review.
    const trainingKey=storageRegistry.training;
    if(own(values,trainingKey)&&(getLocal(trainingKey)===null||getLocal(trainingKey)===undefined)){
      const restored=incoming(trainingKey);
      if(!validTrainingPayload(restored))throw Error('训练备份格式不兼容');
      delete restored._syncOutbox;
      changes.set(trainingKey,JSON.stringify(restored));
    }
    const measurementsKey=storageRegistry.measurements;
    if(own(values,measurementsKey)&&(getLocal(measurementsKey)===null||getLocal(measurementsKey)===undefined)){
      const restored=incoming(measurementsKey);
      if(!Array.isArray(restored))throw Error('身体记录备份格式有误');
      changes.set(measurementsKey,JSON.stringify(restored));
    }
    const traineeKey=storageRegistry.selectedTrainee;
    if(own(values,traineeKey)&&(getLocal(traineeKey)===null||getLocal(traineeKey)===undefined)){
      const restored=values[traineeKey];
      if(typeof restored==='string'&&restored.length>0&&restored.length<=120)changes.set(traineeKey,restored);
    }
    let training=0,pending=0;
    if(own(values,storageRegistry.training)){const d=incoming(storageRegistry.training);if(!object(d))throw Error('训练备份格式有误');training=Array.isArray(d.sets)?d.sets.length:0;pending=object(d._syncOutbox)?Object.keys(d._syncOutbox).length:0;}
    if(own(values,storageRegistry.syncQueue)){const q=incoming(storageRegistry.syncQueue);if(object(q))pending+=Object.keys(q).length;}
    return {changes,healthCount,settingsCount,draftCount,skipped,training,pending};
  }
  // Device-only restore: preview again after consent, compare raw inputs, read back writes.
  // localStorage has no cross-tab transaction; never deliberately overwrite a changed key.
  function applyDeviceRestore(text,storage,expectedChanges,owner=null){
    const observed=new Map(),read=k=>{const value=storage.getItem(k);if(observed.has(k)&&observed.get(k)!==value)throw Error('本机数据已变化，请重新检查');observed.set(k,value);return value;};
    const p=planDeviceRestore(text,read,owner),signature=x=>JSON.stringify([...x.entries()].sort((a,b)=>a[0].localeCompare(b[0])));
    if(signature(p.changes)!==signature(expectedChanges))throw Error('本机数据已变化，请重新检查');
    const written=[];
    try{
      for(const [k,v] of observed)if(storage.getItem(k)!==v)throw Error('本机数据已变化，请重新检查');
      for(const [k,v] of p.changes){const old=observed.get(k);if(storage.getItem(k)!==old)throw Error('本机数据已变化，请重新检查');storage.setItem(k,v);written.push([k,old,v]);if(storage.getItem(k)!==v)throw Error('写入校验失败');}
      return p;
    }catch(e){let rollbackOk=true;for(const [k,old,v] of written.reverse()){try{if(storage.getItem(k)!==v){rollbackOk=false;continue;}if(old===null)storage.removeItem(k);else storage.setItem(k,old);if(storage.getItem(k)!==old)rollbackOk=false;}catch{rollbackOk=false;}}throw Error(rollbackOk?'恢复未完成，已撤回本次可确认写入；请保留原备份。':'恢复未完成，部分写入状态无法确认；请保留页面及原备份，先核对本机数据。');}
  }
  function pendingBackupEntries(training,queue){
    const result=[];for(const [source,ops] of [['legacy-queue',queue],['durable-outbox',training?._syncOutbox]]){if(ops==null)continue;if(typeof ops!=='object'||Array.isArray(ops))throw Error('待同步数据格式异常');for(const [key,op] of Object.entries(ops)){if(!op||typeof op!=='object'||Array.isArray(op))throw Error('待同步操作格式异常');result.push({source,key,kind:op.kind,item_id:op.item_id,deleted:!!op.deleted,payload:op.deleted?null:op.payload});}}return result;
  }
  window.GymRecordCore=Object.freeze({applyDeviceRestore,pendingBackupEntries,venueEquipment,venuePreference,setReference,equipmentRelation,growthEligible,growthKey,growthDelta,growthSummary,delightMilestones,sportContext,sportDraftKey,sportContextError,writeSport,shouldSyncPassively,validDate,context,draftKey,recordError,setOperation,sportOperation,bodyOperation,bodyMetricValue,latestBodyMetrics,writeSet,readDraftRows,trainingProgress,navigationModel,mealProjection,mealChange,manualNutrition,sameContext,isPlanVersion,planEntryType,storageRegistry,collectDeviceBackup,planDeviceRestore});
})();
