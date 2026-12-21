import { dayPlan, targetSets } from '../../src/core/plans.js';
import { addDays } from '../../src/core/date.js';
import { equipmentAlias, isTimed, isDistance } from '../../src/core/movements.js';
import { MUSCLES, MUSCLE_LABELS, JOINTS } from './muscles.js';

// Conservative product heuristics, deliberately not physiological cutoffs or proven prescription.
export const DEFAULTS = Object.freeze({ indirect: 0.5, dailyMuscleCap: 8, fallbackSessionCap: 8, maxWeeklyGrowth: 0.15, recentHeavySets: 3 });
const uncertainNote = /补齐|补录|待确认|待核|估计|回忆|仅记已练|重量待补/;
const median = a => { const s = [...a].sort((x,y)=>x-y); return s.length ? (s[Math.floor((s.length-1)/2)] + s[Math.ceil((s.length-1)/2)])/2 : null; };
const sum = a => a.reduce((s,x)=>s+x,0);
const dateValid = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
const prev = (date, n) => addDays(date,-n);
const validReps = s => Number.isInteger(s.reps) && s.reps>0 && s.reps<=999;
const isWarmup = s => s.setType==='warmup' || /热身组/.test(s.note||'');
const explicitZero = s => s.reps===0;
const unique = a => [...new Set(a)];
const blank = () => Object.fromEntries(Object.keys(MUSCLE_LABELS).map(k=>[k,0]));

// Never modify the global bindLegacyMovements map. Resolve only a uniquely identified custom name.
function resolver(doc) {
  const names = new Map();
  for(const x of doc.movements||[]) if(x?.id?.startsWith('custom:')) {
    const list=names.get(x.name)||[]; list.push(x.id); names.set(x.name,list);
  }
  const custom = new Map();
  for (const [name,id] of [['悬垂举腿','preset:hanging-leg-raise'],['单臂器械划船','preset:one-cable-row'],['农夫行走','preset:farmers-walk']]) {
    const l=names.get(name); if(l?.length===1) custom.set(l[0],id);
  }
  const canonical = id => custom.get(id)||equipmentAlias(id)||id;
  const map = id => MUSCLES[id]||MUSCLES[canonical(id)]||null;
  return {canonical,map};
}
function cleanRows(doc,profileId,date) {
  const seen=new Set();
  return (doc.sets||[]).filter(s=>{
    if(!s||s.profileId!==profileId||!dateValid(s.day)||s.day>date||!s.id||seen.has(s.id)||s.deleted) return false;
    seen.add(s.id); return true;
  });
}
const loadClass = s => isWarmup(s)||explicitZero(s) ? 'excluded' :
  !validReps(s)||uncertainNote.test(s.note||'')||(!['bar','body'].includes(s.mode)&&(!Number.isFinite(s.weight)||s.weight<0)) ? 'uncertain' : 'recorded';
function applyLoad(total, map, sets, factor) {
  if(!map) return;
  for(const k of map.direct) total[k]+=sets;
  for(const k of map.indirect) total[k]+=sets*factor;
}
function exposures(rows, map, factor) {
  const observed=blank(), possible=blank(), direct=blank(), indirect=blank(); let unknown=0, uncertain=0, count=0, excluded=0, withRir=0;
  for(const row of rows) {
    const quality=loadClass(row);
    if(quality==='excluded'){excluded++;continue;}
    count++; if(quality==='uncertain') uncertain++;
    if(Number.isFinite(row.rir)&&row.rir>=0&&row.rir<=10) withRir++;
    const mm=map(row.movementId);
    if(!mm){unknown++;continue;}
    applyLoad(possible,mm,1,factor);
    if(quality==='recorded') {
      applyLoad(observed,mm,1,factor);
      for(const k of mm.direct) direct[k]++;
      for(const k of mm.indirect) indirect[k]++;
    }
  }
  return {observed,possible,direct,indirect,count,excluded,uncertain,unknown,withRir};
}
function performance(rows, id, canonical, date, selectedEquipment) {
  // Exact station, weighing convention and load only; session best reps, not e1RM.
  const valid=rows.filter(s=>s.day<date&&s.day>=prev(date,28)&&canonical(s.movementId)===canonical(id)&&loadClass(s)==='recorded'&&s.equipmentId&&
    (!selectedEquipment||selectedEquipment===s.equipmentId)&&!isTimed(s.movementId)&&!isDistance(s.movementId)&&
    ((['bar','body'].includes(s.mode)&&(s.weight==null||s.weight===0))||(['total','plates','dumbbell','assisted'].includes(s.mode)&&Number.isFinite(s.weight)&&s.weight>0)));
  if(!valid.length)return {status:'unknown'};
  const latest=valid.map(s=>s.day).sort().at(-1), candidates=valid.filter(s=>s.day===latest);
  // Last session's highest-rep representative per exact load; prefer one with two prior sessions.
  const series=[];
  for(const s of candidates) {
    const key=JSON.stringify([s.equipmentId,s.mode,Boolean(s.perSide),s.weight??null]);
    if(series.some(x=>x.key===key))continue;
    const same=valid.filter(t=>JSON.stringify([t.equipmentId,t.mode,Boolean(t.perSide),t.weight??null])===key);
    const days=unique(same.map(t=>t.day)).sort();
    if(days.length<3)continue;
    const best=d=>Math.max(...same.filter(t=>t.day===d).map(t=>t.reps));
    const prior=median(days.slice(0,-1).slice(-3).map(best)), current=best(latest);
    series.push({key,prior,current,days:days.length,latest,decline:prior-current>=2&&(prior-current)/prior>=0.15});
  }
  if(!series.length)return {status:'unknown'};
  // Do not infer fatigue from one bad load among improving/non-declining loads.
  return {status:series.every(s=>s.decline)?'decline':'not-declining',comparisons:series.map(({key,...s})=>s)};
}
function planVolume(scheme,map,factor,canonical) {
  const total=blank(); let sets=0,unknown=0;
  for(const day of Object.values(scheme?.days||{})){
    if(day?.isFreeDay)continue;
    const seen=new Set();
    for(const move of day?.moves||[]){
      if(seen.has(canonical(move.id)))continue;seen.add(canonical(move.id));
      const n=targetSets(move); if(!n){unknown++;continue;}
      sets+=n;const mm=map(move.id);if(mm)applyLoad(total,mm,n,factor);else unknown++;
    }
  }
  return {sets,total,unknown};
}
const capRound = x => Math.max(0,Math.floor(x));
export function recommendToday({document,profileId,date,device={},readiness={},preferences={},options={}}) {
  if(!dateValid(date)||!profileId||!document?.profiles?.some(p=>p.id===profileId)) throw new Error('invalid profile or day');
  const cfg={...DEFAULTS,...options};
  if(!Number.isFinite(cfg.indirect)||cfg.indirect<0||cfg.indirect>1)throw new Error('invalid secondary coefficient');
  // Only coefficient is externally adjustable for this prototype; all safety thresholds fixed.
  for(const k of Object.keys(DEFAULTS))if(k!=='indirect')cfg[k]=DEFAULTS[k];
  const {canonical,map}=resolver(document);
  const rows=cleanRows(document,profileId,date);
  const readOnly={...document,sets:rows};
  const scheduled=dayPlan(readOnly,profileId,date,device.dayOverrides?.[profileId]?.[date]);
  const week=planVolume(scheduled.scheme,map,cfg.indirect,canonical);
  const recent=exposures(rows.filter(s=>s.day>=prev(date,7)&&s.day<date),map,cfg.indirect);
  const today=exposures(rows.filter(s=>s.day===date),map,cfg.indirect);
  const rawWeeks=[1,2,3].map(w=>exposures(rows.filter(s=>s.day>=prev(date,7*w)&&s.day<prev(date,7*(w-1))),map,cfg.indirect));
  // Historical recorded-set baseline excludes explicit warmups/failed zero reps and uncertain rows.
  // Partial week (record starts mid-window) not assumed to be a full low-volume week.
  const earliest=rows.map(s=>s.day).sort()[0];
  // A heavily uncertain week is not a reliable low-volume baseline: omit it rather
  // than pretend its unverified rows never happened. Guard is a product heuristic.
  const completeWeeks=rawWeeks.filter((w,i)=>earliest&&earliest<=prev(date,7*(i+1))&&w.count>0&&w.uncertain/w.count<=0.25).map(w=>w.count-w.uncertain);
  const weeklyBaseline=completeWeeks.length>=2?median(completeWeeks):null;
  const recentDays=unique(rows.filter(s=>s.day<date&&s.day>=prev(date,21)).map(s=>s.day)).sort().slice(-6);
  const sessionCounts=recentDays.map(d=>exposures(rows.filter(s=>s.day===d),map,cfg.indirect).count).filter(n=>n>0);
  const sessionBaseline=median(sessionCounts);
  const wellnessKnown=readiness.painStatus==='none'||readiness.painStatus==='reported';
  const energyKnown=['normal','low','very-low'].includes(readiness.energy);
  const completeReadiness=wellnessKnown&&energyKnown;
  const reasons=[];
  if(completeWeeks.length<2)reasons.push('可比较的完整历史周不足两周，不推断周容量');
  if(rawWeeks.some(w=>w.count>0&&w.uncertain/w.count>0.25))reasons.push('历史周含大量不确定补录，未把该周当成低训练量事实');
  if(!completeReadiness)reasons.push('今日疼痛或精力未确认；仅提供保守预案');
  if(week.sets>0&&weeklyBaseline!=null&&week.sets>weeklyBaseline*(1+cfg.maxWeeklyGrowth))reasons.push('计划周组数显著高于近期记录基线；不追赶未完成组数');
  const activity=(document.sports||[]).filter(s=>s.profileId===profileId&&dateValid(s.day)&&s.day>=prev(date,1)&&s.day<=date);
  if(activity.some(s=>!s.intensity))reasons.push('近期其他运动强度未知，不将它折算成力量组');
  let dayCap=capRound(sessionBaseline??cfg.fallbackSessionCap);
  // Cap increases only after review, not because pain is absent.
  if(sessionCounts.length<3)dayCap=Math.min(dayCap,cfg.fallbackSessionCap);
  if(readiness.energy==='low'||activity.some(s=>/^(high|高|高强度)$/i.test(s.intensity||'')))dayCap=capRound(dayCap*0.65);
  if(readiness.energy==='very-low')dayCap=0;
  const rollingSix=exposures(rows.filter(s=>s.day>=prev(date,6)&&s.day<date),map,cfg.indirect);
  const rollingBudget=weeklyBaseline==null?Infinity:Math.max(0,capRound(weeklyBaseline*(1+cfg.maxWeeklyGrowth))-rollingSix.count-today.count);
  let remaining=Math.min(Math.max(0,dayCap-today.count),rollingBudget);
  const globalStop=Boolean(readiness.redFlag||readiness.painStatus==='acute'||readiness.painStatus==='reported'&&(!Array.isArray(readiness.painAreas)||!readiness.painAreas.length||readiness.painAreas.some(k=>!JOINTS.includes(k)&&!(k in MUSCLE_LABELS))));
  if(globalStop){remaining=0;reasons.push('急性或无法定位的疼痛/危险症状：停止自动力量建议，必要时就医');}
  const skipped=device.skipped?.[profileId]?.[date]||{};
  const taken=new Set();
  const planned=scheduled.moves.filter(({move})=>{const id=canonical(move.id);if(taken.has(id))return false;taken.add(id);return true;});
  const owner=s=>planned.find(x=>canonical(x.move.id)===canonical(s.movementId))||planned.find(x=>x.move.altId&&canonical(x.move.altId)===canonical(s.movementId));
  const doneBy=new Map();
  for(const s of rows.filter(s=>s.day===date&&validReps(s)&&!isWarmup(s))){
    const x=owner(s);if(x)doneBy.set(x.move.id,(doneBy.get(x.move.id)||0)+1);
  }
  const recent1=exposures(rows.filter(s=>s.day===prev(date,1)),map,cfg.indirect);
  const recent2=exposures(rows.filter(s=>s.day===prev(date,2)),map,cfg.indirect);
  const todayApplied={...today.possible};
  const pain=new Set(Array.isArray(readiness.painAreas)?readiness.painAreas:[]);
  const soreness=readiness.soreness||{};
  const priority=Array.isArray(preferences.priorityMuscles)?preferences.priorityMuscles:[];
  const candidates=planned.map(({move,target},index)=>{
    const mm=map(move.id), done=doneBy.get(move.id)||0, remain=target==null?0:Math.max(0,target-done);
    const why=[];let limit=remain;
    let context=null;
    const perf=performance(rows,move.id,canonical,date,device.subs?.[profileId]?.[date]?.[move.id]||move.pointId);
    if(!mm){limit=0;why.push('动作肌群或关节负荷未验证');}
    if(target==null){limit=0;why.push('没有明确目标组数');}
    if(skipped[move.id]){limit=0;why.push('用户已跳过');}
    if(!remain&&target!=null)why.push('已完成计划目标');
    if(globalStop){limit=0;why.push('全局安全停止');}
    if(mm){
      const all=unique([...mm.direct,...mm.indirect,...mm.joints]);
      if(all.some(k=>pain.has(k))){limit=0;why.push('涉及报告疼痛的部位');}
      if(all.some(k=>soreness[k]==='severe')){limit=0;why.push('严重酸痛或活动受限');}
      const last1=Math.max(...[...mm.direct,...mm.indirect].map(k=>recent1.possible[k]),0);
      const last2=Math.max(...[...mm.direct,...mm.indirect].map(k=>recent2.possible[k]),0);
      context={lastDirectDay:rows.filter(s=>s.day<date&&loadClass(s)!=='excluded'&&map(s.movementId)?.direct.some(k=>mm.direct.includes(k))).map(s=>s.day).sort().at(-1)||null,
        yesterdayOverlap:last1,twoDaysAgoOverlap:last2,
        muscleExposure7d:Object.fromEntries(mm.direct.map(k=>[k,{observed:recent.observed[k],possible:recent.possible[k],weekPlan:week.total[k]}]))};
      if(last1>=cfg.recentHeavySets){limit=0;why.push('前一日已有较多重叠刺激；待恢复确认');}
      else if(last2>=cfg.recentHeavySets||all.some(k=>soreness[k]==='moderate')||perf.status==='decline'){limit=Math.min(limit,Math.ceil(remain/2));why.push('近期重叠刺激、酸痛或同条件表现下降；减量');}
      if(perf.status==='unknown')why.push('同条件表现样本不足，不自动加重');
    }
    return {id:move.id,name:move.name,group:move.group||'',target,done,remainingTarget:remain,limit,sets:0,why,performance:perf,context,mm,index};
  });
  const allowed=c=>c.limit>c.sets&&c.mm&&[...c.mm.direct,...c.mm.indirect].every(k=>todayApplied[k]+(c.mm.direct.includes(k)?1:cfg.indirect)<=cfg.dailyMuscleCap);
  // First distribute work to broad coverage. Then diminishing-priority score for remaining sets.
  // Equal set counts for joint/shared exercises are not required: each person has independent cap.
  function give(c){c.sets++;remaining--;applyLoad(todayApplied,c.mm,1,cfg.indirect);}
  for(let round=0;round<2&&remaining>0;round++) for(const c of candidates) if(remaining>0&&c.sets===round&&allowed(c))give(c);
  while(remaining>0){
    const possible=candidates.filter(allowed);
    if(!possible.length)break;
    const score=c=>{
      const deficit=median(c.mm.direct.map(k=>Math.max(0,Math.min(1,((week.total[k]||0)-recent.possible[k]-todayApplied[k]) / Math.max(1,week.total[k]||1)))))||0;
      const bias=c.mm.direct.some(k=>priority.includes(k))?0.8:0;
      // Preference cannot override safety or plan, and cannot select an extra off-plan movement.
      return 2*deficit+bias+0.1*(c.group==='shared')-0.6*c.sets-0.1*c.index;
    };
    possible.sort((a,b)=>score(b)-score(a)||a.index-b.index);give(possible[0]);
  }
  const recommendations=candidates.map(({mm,index,limit,...c})=>({...c,status:c.sets===0?(c.remainingTarget===0?'complete':'defer'):c.sets<c.remainingTarget?'reduce':'planned',why:[...c.why,...(c.sets<c.remainingTarget&&c.sets<limit?['今日总量或肌群上限']:[])]}));
  if(scheduled.day.isFreeDay)reasons.push('自由日不自动补课');
  if(!sessionCounts.length)reasons.push('无历史；低置信度，保持少量且仅限已确认计划');
  return {date,profileId,schemeName:scheduled.scheme?.name||null,freeDay:scheduled.day.isFreeDay,plan:week,recent,today,weeklyBaseline,baselineWeeks:completeWeeks.length,sessionBaseline,rawWeeks:rawWeeks.map(w=>({recorded:w.count-w.uncertain,total:w.count,excluded:w.excluded,uncertain:w.uncertain})),dayCap,rollingBudget:Number.isFinite(rollingBudget)?rollingBudget:null,provisional:!completeReadiness||recent.unknown>0||recent.uncertain>0||recent.withRir<recent.count||!sessionCounts.length||completeWeeks.length<2,globalStop,reasons,recommendations,totalRecommended:sum(recommendations.map(x=>x.sets)),projectedToday:todayApplied,weightAdvice:'不自动加重；按同条件历史和当日试做判断，保留约2–3次余力；疼痛时停止'};
}
