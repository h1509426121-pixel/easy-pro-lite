(() => {
  const dayNames = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const categoryOptions = ['胸', '背', '肩', '腿', '臀', '腹', '臂', '综合', '休息'];

  function cloneDay(item) {
    return {
      ...item,
      moves: (item.moves ?? []).map(move => ({ ...move })),
    };
  }

  function cloneDays(days) {
    return Object.fromEntries(Object.entries(days).map(([key, item]) => [key, cloneDay(item)]));
  }

  function profileTemplateKey(profile) {
    if (['he','yu','balanced','blank'].includes(profile?.planTemplate)) return profile.planTemplate;
    // Legacy profiles keep their existing template until explicitly edited.
    const name = profile?.name?.trim() ?? '';
    if (name.includes('玉')) return 'yu';
    if (name.includes('何')) return 'he';
    return 'balanced';
  }

  const sharedOverview = {
    title: '计划说明',
    paragraphs: [
      '按实际记录评估训练分配，避免重复训练相同肌群，兼顾全身力量与恢复。',
      '新方案在周一、二、四、五交替安排上下肢训练，主要动作模式每周练两次，同类训练间隔约 72 小时。绝大多数计划组共同轮换，单次目标 45–55 分钟；周三和周末自由安排。',
      '共同训练可轮换器械，各自选择适合的负荷，个人计划按实际需要调整。',
      '常规动作默认 3 组，核心等特殊动作保留原目标；按实际恢复与动作质量调整训练量，不强制完成或加组。',
    ],
    rules: [
      '训练前按需要热身，按实际完成情况记录。',
      '复合动作歇 2–3 分钟，孤立动作歇 60–120 秒。',
      '前两周每组保留约 3 次余力，不主动追求力竭。',
      '所有正式组均能标准完成目标次数上限且仍有余力时，再小幅增加重量。',
      '睡眠不足、明显疲劳或肌肉酸痛影响动作时，适当减少组数或重量。',
      '每次按实际情况记录动作、重量及次数，其他运动按需补充。',
      '身体状态允许时，利用剩余时间进行 10–15 分钟轻至中等强度有氧。',
      '每两周根据力量进步、肌肉恢复和身体反馈调整训练量。',
    ],
    safetyNotice: '如出现异常头晕、心悸、胸痛或气短，应立即停止训练并及时进行医疗评估。',
  };

  const personalFocus = {
    he: '力量进阶：兼顾卧推、下肢、核心和全身均衡。',
    yu: '臀腿与全身均衡：按实际能力选择负荷，兼顾恢复。',
    balanced: '周内四分化上下肢交替，周三与周末自由安排。',
    blank: '自由安排：未预设固定课表，按需自由添加每日动作。',
  };

  const templates = {
    he: {
      days: {
        1: {
          title: '下肢A：臀腿＋核心',
          category: '腿',
          note: '周一下肢共同轮换前 3 项，随后独立练提踵与平板支撑（共 9 正式组）。',
          moves: [
            { id: 'preset:leg-press', name: '倒蹬', target: '2 组 × 10–12 次', group: 'shared' },
            { id: 'preset:seated-leg-curl', name: '坐姿腿弯举', target: '2 组 × 10–15 次', group: 'shared' },
            { id: 'equipment:eq-16', name: '器械臀桥', target: '2 组 × 10–15 次', group: 'shared' },
            { id: 'equipment:eq-12', name: '提踵', target: '2 组 × 12–15 次', group: 'solo' },
            { id: 'preset:plank', name: '平板支撑', target: '1 组 × 30–45 秒', group: 'solo' },
          ],
          isFreeDay: false,
        },
        2: {
          title: '上肢A：胸部＋背部',
          category: '胸',
          note: '推拉协同（卧推可按目标稳步进阶），组间轮换高位下拉与胸托划船，最后补 1 组器械夹胸（共 9 组）。',
          moves: [
            { id: 'preset:bench-press', name: '平板杠铃卧推', target: '3 组 × 8–12 次（保留约 3 次余力）', group: 'shared' },
            { id: 'preset:lat-pulldown', name: '高位下拉', target: '3 组 × 10–12 次', group: 'shared' },
            { id: 'preset:chest-supported-row', name: '胸托划船', target: '2 组 × 10–12 次', group: 'shared' },
            { id: 'preset:pec-deck-fly', name: '器械夹胸', target: '1 组 × 12–15 次', group: 'solo' },
          ],
          isFreeDay: false,
        },
        3: {
          title: '周三自由日（不设计划）',
          category: '休息',
          note: '今天不排固定任务，歇着、散步或随便动动都行；要记录用下面的入口。',
          moves: [],
          isFreeDay: true,
        },
        4: {
          title: '下肢B：臀腿后链＋核心',
          category: '腿',
          note: '同周一间隔 72 小时再次刺激下肢后链与臀部，收尾提踵与鸟狗式稳固核心与腰部（共 9 组）。',
          moves: [
            { id: 'preset:leg-press', name: '倒蹬', target: '2 组 × 10–12 次', group: 'shared' },
            { id: 'preset:seated-leg-curl', name: '坐姿腿弯举', target: '2 组 × 10–15 次', group: 'shared' },
            { id: 'equipment:eq-16', name: '器械臀桥', target: '2 组 × 10–15 次', group: 'shared' },
            { id: 'equipment:eq-12', name: '提踵', target: '1 组 × 12–15 次', group: 'solo' },
            { id: 'preset:bird-dog', name: '鸟狗式', target: '2 组 × 每侧 10 次', group: 'solo' },
          ],
          isFreeDay: false,
        },
        5: {
          title: '上肢B：胸背＋肩部＋手臂',
          category: '胸',
          note: '周二胸背隔 72 小时迎第二次卧推，轮换绳索划船与侧平举，收尾补后束与锤式弯举（共 9 组）。',
          moves: [
            { id: 'preset:bench-press', name: '平板杠铃卧推', target: '3 组 × 8–12 次', group: 'shared' },
            { id: 'preset:seated-cable-row', name: '坐姿绳索划船', target: '2 组 × 10–12 次', group: 'shared' },
            { id: 'preset:cable-lateral-raise', name: '绳索侧平举', target: '2 组 × 12–15 次', group: 'shared' },
            { id: 'preset:machine-reverse-fly', name: '反向飞鸟', target: '1 组 × 12–15 次', group: 'solo' },
            { id: 'preset:hammer-curl', name: '哑铃锤式弯举', target: '1 组 × 10–12 次', group: 'solo' },
          ],
          isFreeDay: false,
        },
        6: {
          title: '周末自由日（不设计划）',
          category: '休息',
          note: '今天不排项目，歇着、加练或随便动动都行；要记录用下面三个入口。',
          moves: [],
          isFreeDay: true,
        },
        7: {
          title: '周末自由日（不设计划）',
          category: '休息',
          note: '今天不排项目，歇着、加练或随便动动都行；要记录用下面三个入口。',
          moves: [],
          isFreeDay: true,
        },
      },
    },
    balanced: {
      days: {
        1: {
          title: '下肢A：臀腿＋核心',
          category: '腿',
          note: '',
          moves: [
            { id: 'preset:leg-press', name: '倒蹬', target: '3 组 × 10–12 次', group: 'shared' },
            { id: 'preset:seated-leg-curl', name: '坐姿腿弯举', target: '3 组 × 10–15 次', group: 'shared' },
            { id: 'equipment:eq-16', name: '器械臀桥', target: '3 组 × 10–15 次', group: 'shared' },
            { id: 'preset:core-training', name: '核心训练', target: '3 组 × 10–15 次', group: 'shared' },
          ],
          isFreeDay: false,
        },
        2: {
          title: '上肢A：胸部＋背部',
          category: '胸',
          note: '',
          moves: [
            { id: 'preset:bench-press', name: '平板杠铃卧推', target: '3 组 × 8–12 次', group: 'shared', altId: 'preset:machine-chest-press', altName: '坐姿器械推胸' },
            { id: 'preset:lat-pulldown', name: '高位下拉', target: '3 组 × 10–12 次', group: 'shared' },
            { id: 'preset:chest-supported-row', name: '胸托划船', target: '3 组 × 10–12 次', group: 'shared' },
          ],
          isFreeDay: false,
        },
        3: {
          title: '自由安排',
          category: '休息',
          note: '',
          moves: [],
          isFreeDay: true,
        },
        4: {
          title: '下肢B：臀腿后链＋核心',
          category: '腿',
          note: '',
          moves: [
            { id: 'preset:leg-press', name: '倒蹬', target: '3 组 × 10–12 次', group: 'shared' },
            { id: 'preset:seated-leg-curl', name: '坐姿腿弯举', target: '3 组 × 10–15 次', group: 'shared' },
            { id: 'equipment:eq-16', name: '器械臀桥', target: '3 组 × 10–15 次', group: 'shared' },
            { id: 'preset:core-training', name: '核心训练', target: '3 组 × 10–15 次', group: 'shared' },
          ],
          isFreeDay: false,
        },
        5: {
          title: '上肢B：胸背＋肩部＋手臂',
          category: '肩',
          note: '',
          moves: [
            { id: 'preset:bench-press', name: '平板杠铃卧推', target: '3 组 × 8–12 次', group: 'shared', altId: 'preset:machine-chest-press', altName: '坐姿器械推胸' },
            { id: 'preset:seated-cable-row', name: '坐姿绳索划船', target: '3 组 × 10–12 次', group: 'shared' },
            { id: 'preset:cable-lateral-raise', name: '绳索侧平举', target: '3 组 × 12–15 次', group: 'shared' },
            { id: 'preset:machine-reverse-fly', name: '反向飞鸟', target: '3 组 × 12–15 次', group: 'shared' },
          ],
          isFreeDay: false,
        },
        6: {
          title: '自由安排',
          category: '休息',
          note: '',
          moves: [],
          isFreeDay: true,
        },
        7: {
          title: '自由安排',
          category: '休息',
          note: '',
          moves: [],
          isFreeDay: true,
        },
      },
    },
    blank: {
      days: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(w => [w, {
        title: '自由安排',
        category: '休息',
        note: '',
        moves: [],
        isFreeDay: true,
      }])),
    },
  };

  function localDate(date = new Date()) {return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');}
  function shortDate(iso){const [,m,d]=iso.split('-').map(Number);return `${m}月${d}日`;}
  function displayTitle(title){return String(title??'').replace(/^上肢[AB]：|^下肢[AB]：/,'').replace(/^周[一二三四五六日]自由日（不设计划）$|^周末自由日（不设计划）$/,'自由安排');}
  function weekdayNumber(isoDay) {
    const [year, month, date] = isoDay.split('-').map(Number);
    const jsDay = new Date(year, month - 1, date).getDay();
    return jsDay === 0 ? 7 : jsDay;
  }

  function currentWeekDates(todayIso, localDate) {
    const [year, month, date] = todayIso.split('-').map(Number);
    const dow = weekdayNumber(todayIso);
    const dates = {};
    for (let w = 1; w <= 7; w++) {
      dates[w] = localDate(new Date(year, month - 1, date + (w - dow)));
    }
    return dates;
  }

  function getTemplate(profile) {
    const key = profileTemplateKey(profile);
    return {
      key,
      template: templates[key] ?? templates.balanced,
      focusText: personalFocus[key] ?? personalFocus.balanced,
    };
  }

  function targetSets(move){const n=move?.targetSets;if(Number.isInteger(n)&&n>0&&n<=99)return n;const m=String(move?.target??'').match(/^(\d+)\s*组/);return m&&Number(m[1])>0&&Number(m[1])<=99?Number(m[1]):null;}
  function formatTarget(move){const n=targetSets(move),s=String(move?.target??'');return n==null?s:/^\d+\s*组/.test(s)?s.replace(/^\d+\s*组/,n+' 组'):n+' 组'+(s?' · '+s:'');}
  function muscleLabel(day){if(day.isFreeDay)return '自由';const title=String(day.title??'');const groups=[['胸','胸'],['背','背'],['肩','肩'],['手臂','臂'],['臀','臀'],['腿','腿'],['核心','腹']].filter(([word])=>title.includes(word)).map(([,short])=>short);return groups.length>3?groups.slice(0,2).join('')+'+':groups.length?groups.join(''):day.category;}
  function inferCategory(title, moves = [], isFreeDay = false) {
    if (isFreeDay) return '休息';
    const text = [title, ...(moves ?? []).map(m => m?.name ?? '')].join(' ');
    if (/卧推|推胸|夹胸/.test(text) && !/臀|腿|深蹲|倒蹬/.test(text)) return '胸';
    if (/深蹲|倒蹬|腿弯举|腿屈伸|臀桥|髋外展|提踵/.test(text) && !/胸|背|肩|卧推|推胸|夹胸|下拉|划船|引体|侧平举/.test(text)) return /臀/.test(title) ? '臀' : '腿';
    if (/下拉|划船|引体/.test(text) && !/胸|卧推/.test(text)) return '背';
    if (/侧平举|推肩|反向飞鸟|面拉/.test(text) && !/胸|背/.test(text)) return '肩';
    if (/弯举|下压|臂屈伸/.test(text) && !/胸|背/.test(text)) return '臂';
    if (/平板支撑|死虫|鸟狗|核心|举腿/.test(text) && (moves ?? []).length <= 2) return '腹';
    return '综合';
  }
  function sanitizeOverride(override, fallback) {
    const free = override.isFreeDay !== undefined ? Boolean(override.isFreeDay)
      : (override.category === '休息' && !(override.moves?.length));
    return {
      title: String(override.title ?? fallback.title),
      category: String(override.category ?? fallback.category),
      note: String(override.note ?? ''),
      moves: Array.isArray(override.moves) ? override.moves.map(m => ({ ...m })) : fallback.moves.map(m => ({ ...m })),
      isFreeDay: free,
    };
  }

  const standardGroupsFrom='2026-12-08';
  const specialGroupMoves=new Set(['preset:plank','preset:bird-dog','preset:dead-bug']);
  // Owner-confirmed joint training baseline starting Dec 8.
  // Earlier dates retain legacy reference defaults; custom days remain authoritative.
  const jointWeekStart='2026-12-08';
  const jointMove=(id,name,pointId,targetSets,reps)=>({id,name,pointId,targetSets,target:targetSets+' 组 × '+reps+' 次',group:'shared'});
  const jointBench=()=>({...jointMove('preset:bench-press','平板杠铃卧推','eq-29',4,'8–12'),altId:'preset:machine-chest-press',altName:'坐姿器械推胸'});
  function confirmedJointWeek(){
    const note='';
    return {
      2:{title:'上肢A：胸背',category:'胸',note,isFreeDay:false,moves:[
        jointBench(),
        jointMove('preset:lat-pulldown','高位下拉','eq-03a-2',4,'10–12'),
        jointMove('preset:chest-supported-row','胸托划船','eq-42',3,'10–12'),
        jointMove('preset:pec-deck-fly','器械夹胸','eq-05',3,'12–15'),
      ]},
      4:{title:'下肢B：臀腿',category:'腿',note,isFreeDay:false,moves:[
        jointMove('equipment:eq-37','哈克深蹲','eq-37',4,'8–12'),
        jointMove('preset:seated-leg-curl','坐姿腿弯举','eq-15',4,'10–12'),
        jointMove('equipment:eq-16','器械臀桥','eq-16',4,'10–12'),
        jointMove('preset:hip-abduction','坐姿髋外展','eq-21',3,'12–15'),
      ]},
      5:{title:'上肢B：胸背肩',category:'胸',note,isFreeDay:false,moves:[
        jointBench(),
        jointMove('preset:seated-cable-row','坐姿绳索划船','eq-03b',4,'10–12'),
        jointMove('preset:machine-lateral-raise','器械侧平举','eq-06',3,'12–15'),
        jointMove('preset:machine-reverse-fly','反向飞鸟','eq-05',3,'12–15'),
      ]},
    };
  }
  function getWeekPlan(profile, customDays, {legacyDefaults=false,date=localDate()}={}) {
    const { key, template, focusText } = getTemplate(profile);
    const isPair = key === 'he' || key === 'yu';
    const days = cloneDays((isPair ? templates.he : template).days);
    if (isPair) {
      for(const day of Object.values(days)){day.moves=day.moves.map(move=>({...move,group:'shared'}));day.note='';}
      if(key==='yu'){const day=days[4];day.moves=day.moves.map(move=>move.id==='equipment:eq-12'?{id:'preset:hip-abduction',name:'坐姿髋外展',target:'1 组 × 12–15 次',group:'solo'}:move);day.note='将提踵换为坐姿髋外展';}
      for(const w of [2,5])days[w].moves=days[w].moves.map(move=>move.id==='preset:bench-press'?{...move,altId:'preset:machine-chest-press',altName:'器械推胸'}:move);
    } else if (key === 'balanced') {
      for (const day of Object.values(days)) { day.moves = day.moves.map(move => ({ ...move, group: 'shared' })); day.note = ''; }
    }
    if(!legacyDefaults)for(const day of Object.values(days))day.moves=day.moves.map(move=>specialGroupMoves.has(move.id)?move:{...move,targetSets:3,target:formatTarget({...move,targetSets:3})});
    if(!legacyDefaults&&date>=jointWeekStart&&isPair)Object.assign(days,confirmedJointWeek());
    let customCount = 0;
    if (customDays && typeof customDays === 'object') {
      for (let w = 1; w <= 7; w++) {
        const override = customDays[String(w)] ?? customDays[w];
        if (override && typeof override === 'object') {
          days[w] = sanitizeOverride(override, days[w]);
          customCount++;
        }
      }
    }
    // Upgrade existing custom plans without changing their other exercises or targets.
    for (const day of Object.values(days)) {
      day.note = String(day.note ?? '').replaceAll('俯卧腿弯举', '坐姿腿弯举');
      day.moves = day.moves.map(move => {
        const next = { ...move, targetSets:targetSets(move) };
        if (next.id === 'equipment:eq-41' || next.name === '俯卧腿弯举' || next.name === '俯卧腿弯举机') {
          next.id = 'preset:seated-leg-curl';
          next.name = '坐姿腿弯举';
          delete next.pointId;
        }
        if (next.altId === 'equipment:eq-41' || next.altName === '俯卧腿弯举') {
          next.altId = 'preset:seated-leg-curl';
          next.altName = '坐姿腿弯举';
        }
        return next;
      });
    }
    return {
      isCustom: customCount > 0,
      focusText,
      days,
    };
  }

  function getDayPlan(profile, customDays, weekday, options) {
    const week = getWeekPlan(profile, customDays, options);
    return {
      weekday,
      dayName: dayNames[weekday] ?? '今天',
      ...(week.days[weekday] ?? week.days[1]),
    };
  }

  function recordPlanTransition(profile,before,after,today){
    if(!profile||JSON.stringify(before)===JSON.stringify(after))return false;
    const versions=Array.isArray(profile.planVersions)?profile.planVersions.slice():[];
    if(versions.some(v=>!v||!/^\d{4}-\d{2}-\d{2}$/.test(v.from)||!v.days))throw Error('历史计划格式异常，请先备份。');
    if(versions.some(v=>v.from>today))throw Error('设备日期早于已有计划版本，请核对日期。');
    if(!versions.length){const monday=currentWeekDates(today,localDate)[1];if(monday<today)versions.push({from:monday,capturedOn:today,basis:'prior-reference',days:JSON.parse(JSON.stringify(before))});}
    const next={from:today,capturedOn:today,basis:'effective',days:JSON.parse(JSON.stringify(after))};
    profile.planVersions=[...versions.filter(v=>v.from!==today),next].sort((a,b)=>a.from.localeCompare(b.from));
    return true;
  }
  function resolveDayPlan(profile,customDays,date,today=localDate()){
    const weekday=weekdayNumber(date);
    const current=getDayPlan(profile,customDays,weekday,{date,legacyDefaults:date<today&&date<standardGroupsFrom});
    if(date>=today)return current;
    const versions=Array.isArray(profile?.planVersions)?profile.planVersions:[];
    const chosen=versions.filter(v=>v?.from<=date&&v.days?.[weekday]).sort((a,b)=>b.from.localeCompare(a.from))[0];
    return chosen?{weekday,dayName:dayNames[weekday],...JSON.parse(JSON.stringify(chosen.days[weekday])),historyBasis:chosen.basis==='prior-reference'?'修改前参考计划':'历史计划版本'}:{...current,historyBasis:'历史计划未留档 · 按当前计划参考'};
  }

  // One allocation per recorded set. Exact matches first; augmenting paths then
  // maximize fulfilled known targets without stealing a set from another action.
  // Unknown targets receive only otherwise unallocated valid records.
  function planStatus(day,progress,canonical=id=>id){
    const unique=rows=>[...new Map((rows||[]).filter(s=>s?.id).map(s=>[s.id,s])).values()];
    const rows=unique(progress?.validSets),allRows=unique([...(progress?.allSets||rows),...rows]);
    const moves=(day.isFreeDay?[]:(day.moves||[])).map(move=>({move,target:targetSets(move),done:0,actual:0,validActual:0,complete:false}));
    const exact=moves.map(x=>canonical(x.move.id));
    const alt=moves.map(x=>x.move.altId?canonical(x.move.altId):null);
    const match=(i,s)=>{const id=canonical(s.movementId);return id===exact[i]||(alt[i]!==null&&id===alt[i]);};
    const slots=[],owners=new Map(),assigned=new Map();
    for(let i=0;i<moves.length;i++)if(moves[i].target!==null){
      for(let k=0;k<moves[i].target;k++)slots.push(i);
    }
    const claim=(slot,row)=>{assigned.set(slot,row);owners.set(row.id,slot);};
    // Prefer exact matches initially. Reassign only when necessary to fill more targets.
    for(let slot=0;slot<slots.length;slot++){
      const row=rows.find(s=>!owners.has(s.id)&&canonical(s.movementId)===exact[slots[slot]]);
      if(row)claim(slot,row);
    }
    function augment(slot,seen){
      const i=slots[slot],candidates=rows.filter(s=>match(i,s)).sort((a,b)=>Number(canonical(b.movementId)===exact[i])-Number(canonical(a.movementId)===exact[i]));
      for(const row of candidates)if(!seen.has(row.id)&&!owners.has(row.id)){seen.add(row.id);claim(slot,row);return true;}
      for(const row of candidates){if(seen.has(row.id))continue;seen.add(row.id);const owner=owners.get(row.id);if(owner!==undefined&&augment(owner,seen)){claim(slot,row);return true;}}
      return false;
    }
    for(let slot=0;slot<slots.length;slot++)if(!assigned.has(slot))augment(slot,new Set());
    const allocated=new Map();
    for(const [slot,row] of assigned){const i=slots[slot];moves[i].done++;allocated.set(row.id,i);}
    for(let i=0;i<moves.length;i++)if(moves[i].target===null){
      for(const row of rows)if(!allocated.has(row.id)&&match(i,row)){allocated.set(row.id,i);moves[i].done++;}
    }
    const validIds=new Set(rows.map(s=>s.id));
    for(const row of allRows){
      let i=allocated.get(row.id);
      if(i===undefined){i=exact.findIndex(id=>id===canonical(row.movementId));if(i<0)i=moves.findIndex((_,k)=>match(k,row));}
      if(i>=0&&i!==undefined){moves[i].actual++;if(validIds.has(row.id))moves[i].validActual++;}
    }
    for(const x of moves)x.complete=x.target!==null&&x.done>=x.target;
    return {moves,complete:!day.isFreeDay&&moves.length>0&&moves.every(x=>x.complete),started:Boolean(progress?.setCount||allRows.length||progress?.sportNames?.length)};
  }

  function mount({
    element,
    person,
    canRecord,
    localDate,
    dateLabel,
    allMovements,
    readCustomDays,
    readPlanProfile = ()=>person(),
    saveCustomDay,
    resetCustomPlan,
    canonicalMove = id=>id,
    readProgress = ()=>null,
    onApplyToday,
  }) {
    element.innerHTML = `
      <section class="plan-day-card" aria-labelledby="plan-day-title">
        <div class="plan-week-strip" id="plan-week-strip" role="tablist" aria-label="选择星期"></div>
        <div id="plan-day-body" class="plan-day-body">
          <div class="journal-card-head plan-day-head">
            <div>
              <p class="journal-history-meta" id="plan-day-meta"></p>
              <h2 id="plan-day-title" tabindex="-1"></h2>
              <p class="journal-history-meta" id="plan-day-progress" hidden></p>
            </div>
            <div class="journal-actions">
              <button class="journal-quiet" type="button" id="plan-edit-day" aria-label="编辑每周计划">编辑</button>
            </div>
          </div>
          <div id="plan-moves-list" class="plan-moves-list"></div>
          <div id="plan-quick-actions" class="plan-free-actions"></div>
          <details class="plan-note-panel"><summary>训练提示</summary><p class="plan-day-note" id="plan-day-note"></p></details>
        </div>
      </section>
      <dialog class="journal-picker journal-plan-dialog" id="plan-editor" aria-labelledby="plan-editor-title">
        <div class="journal-picker-head">
          <h2 id="plan-editor-title">课表设置</h2>
          <button class="journal-quiet" type="button" id="plan-close-editor">关闭</button>
        </div>
        <form class="journal-form" id="plan-editor-form">
          <div class="journal-field"><label for="plan-edit-title">训练主题</label><input id="plan-edit-title" type="text" maxlength="32" required></div>
          <label class="plan-check-label"><input id="plan-edit-freeday" type="checkbox"> 自由日</label>
          <details class="plan-add-more" id="plan-advanced"><summary>更多设置</summary>
            <div class="journal-field">
              <label for="plan-edit-category">主练部位</label>
              <select id="plan-edit-category">
                ${categoryOptions.map(c => `<option value="${c}">${c === '休息' ? '自由 / 休息' : c}</option>`).join('')}
              </select>
            </div>
            <div class="journal-field"><label for="plan-edit-note">备注</label><textarea id="plan-edit-note" rows="2" maxlength="160"></textarea></div>
            <div class="journal-field"><label for="plan-edit-add-group">新动作轮换方式</label><select id="plan-edit-add-group"><option value="shared">共同轮换</option><option value="solo">个人独立</option></select></div>
          </details>
          <div id="plan-edit-moves-section" class="journal-form">
            <div id="plan-edit-moves" class="plan-edit-moves"></div>
            <select id="plan-edit-add-move" aria-label="添加动作"></select>
          </div>
          <details class="plan-add-more"><summary>恢复推荐计划</summary><div class="journal-actions"><button class="journal-quiet" type="button" id="plan-reset-day" aria-label="恢复当天推荐">恢复当天</button><button class="journal-quiet" type="button" id="plan-reset-template" aria-label="恢复整周默认计划" hidden>恢复整周</button></div></details>
          <p class="journal-feedback" id="plan-editor-feedback" role="status"></p>
          <details class="journal-card plan-insight" id="plan-insight" hidden aria-labelledby="plan-insight-title">
            <summary id="plan-insight-title">${sharedOverview.title}</summary>
            <div id="plan-insight-copy" class="plan-insight-copy">
              ${sharedOverview.paragraphs.map(text => `<p>${text}</p>`).join('')}
            </div>
            <details class="plan-rules-details">
              <summary>训练规则与安全提示</summary>
              <div class="plan-rules-body">
                <p class="plan-focus-text" id="plan-focus-text"></p>
                <ol class="plan-rules-list">
                  ${sharedOverview.rules.map(rule => `<li>${rule}</li>`).join('')}
                </ol>
                <p class="plan-safety-note">${sharedOverview.safetyNotice}</p>
              </div>
            </details>
          </details>
        </form>
        <div class="plan-editor-footer"><button class="journal-primary" type="submit" form="plan-editor-form" id="plan-save-day" aria-label="保存此天计划">保存</button></div>
      </dialog>`;

    const get = id => element.querySelector('#' + id);
    let lastPlanToday=localDate();
    let selectedWeekday = weekdayNumber(lastPlanToday);
    let followToday=true;
    let editingMoves = [];
    let editorContext=null;
    let saving = false;
    let categoryManual = false;
    function syncInferredCategory() {
      if (categoryManual) return;
      const inferred = inferCategory(get('plan-edit-title').value, editingMoves, get('plan-edit-freeday')?.checked);
      if (categoryOptions.includes(inferred)) get('plan-edit-category').value = inferred;
    }

    function node(tag, className, text) {
      const item = document.createElement(tag);
      if (className) item.className = className;
      if (text !== undefined) item.textContent = text;
      return item;
    }

    function stepDay(delta) {
      const next = selectedWeekday + delta;
      if (next < 1 || next > 7) return;
      selectedWeekday = next;
      followToday=selectedWeekday===weekdayNumber(localDate());
      render();
      GymCatalog.animateSlide?.(get('plan-day-body'), delta);
    }

    function appendMoveCard(container, move) {
      const card=node('div','plan-move-item'),info=node('div','plan-move-info');
      info.append(node('strong',null,move.name));
      if(move.altId)info.append(node('small','journal-history-meta','备选 · '+(move.altName||'替代动作')));
      card.append(info);
      if(move.target||move.targetSets)card.append(node('span','journal-history-meta plan-move-target',formatTarget(move)));
      container.append(card);
    }

    function refreshAddOptions(){
      const select=get('plan-edit-add-move'),seen=new Set(editingMoves.map(m=>canonicalMove(m.id)));
      select.replaceChildren();const placeholder=node('option',null,'＋ 添加动作');placeholder.value='';placeholder.disabled=true;placeholder.hidden=true;select.append(placeholder);
      for(const item of allMovements()){const id=canonicalMove(item.id);if(seen.has(id))continue;seen.add(id);const opt=node('option',null,item.name);opt.value=item.id;select.append(opt);}
      select.value='';select.disabled=select.options.length===1;
      window.EasyInteraction?.sync(select);
    }
    function renderEditMoves() {
      const free = get('plan-edit-freeday').checked;
      get('plan-edit-moves-section').hidden = free;
      const container = get('plan-edit-moves');
      container.replaceChildren();
      if (free) return;
      if (!editingMoves.length) {
        container.append(node('p', 'journal-empty', '还没有动作'));
        return;
      }
      editingMoves.forEach((move, idx) => {
        const row = node('div', 'plan-edit-move-row');
          row.append(node('strong', null, move.group==='solo'?`个人 · ${move.name}`:move.name));
        const target = node('input');
        target.type = 'text';
        target.maxLength = 40;
        target.placeholder = '次数或说明';
        target.value = targetSets(move)!=null?String(move.target??'').replace(/^\d+\s*组\s*[×xX·]?\s*/,''):String(move.target??'');
        target.dataset.editMoveIdx = String(idx);
        const del = node('button', 'ep-icon-button');window.EasyIcons.set(del,'circle-minus');del.classList.add('ep-delete-action');del.setAttribute('aria-label','移除'+move.name);
        del.type = 'button';
        del.dataset.removeMoveIdx = String(idx);
        const count=node('input');count.type='number';count.min='1';count.max='99';count.step='1';count.value=targetSets(move)??'';count.placeholder='组数';count.setAttribute('aria-label',move.name+'目标组数');count.dataset.editSetsIdx=String(idx);target.setAttribute('aria-label',move.name+'训练目标说明');row.append(count,target, del);
        container.append(row);
      });
    }

    function openEditor() {
      const profile = person();
      if (!profile || !canRecord()) return;
      const customDays = readCustomDays(profile.id);
      const dayPlan = getDayPlan(profile, customDays, selectedWeekday);
      editorContext={profileId:profile.id,weekday:selectedWeekday,expected:JSON.stringify(customDays?.[selectedWeekday]??null)};
      get('plan-editor-title').textContent = `编辑${dayNames[selectedWeekday]} · ${profile.name}`;
      get('plan-edit-title').value = dayPlan.title;
      categoryManual = false;
      get('plan-edit-category').value = categoryOptions.includes(dayPlan.category) ? dayPlan.category : '综合';
      get('plan-edit-note').value = dayPlan.isFreeDay ? '' : (dayPlan.note ?? '');
      get('plan-edit-freeday').checked = Boolean(dayPlan.isFreeDay);
      get('plan-editor-feedback').textContent = '';

      editingMoves = dayPlan.moves.map(m => ({ ...m }));
      get('plan-advanced').open=false;
      refreshAddOptions();
      get('plan-edit-add-group').value = 'shared';
      renderEditMoves();
      initialEdit=editSignature();const editor=get('plan-editor');editor.showModal();get('plan-editor-form').scrollTop=0;
    }

    function render() {
      if (element.hidden) return;
      const profile = person()?readPlanProfile(person().id):null;
      const todayIso = localDate();
      const todayDow = weekdayNumber(todayIso);
      if(todayIso!==lastPlanToday){if(followToday)selectedWeekday=todayDow;lastPlanToday=todayIso;}
      const weekDates = currentWeekDates(todayIso, localDate);
      const customDays = profile ? readCustomDays(profile.id) : null;
      const week = getWeekPlan(profile, customDays);

      get('plan-focus-text').textContent = week.focusText;
      get('plan-insight').hidden = ['balanced', 'blank'].includes(profileTemplateKey(profile));

      const strip = get('plan-week-strip');
      strip.replaceChildren();
      for (let w = 1; w <= 7; w++) {
        const dayItem = resolveDayPlan(profile,customDays,weekDates[w],todayIso);
        const subText = muscleLabel(dayItem);
        const btn = node('button', 'plan-week-tab');
        btn.type = 'button';
        btn.setAttribute('role', 'tab');
        btn.dataset.weekday = String(w);
        btn.setAttribute('aria-selected', String(w === selectedWeekday));
        btn.dataset.today = String(w === todayDow);
        btn.setAttribute('aria-label',dayNames[w]+'，'+subText+(w===todayDow?'，今天':''));
        btn.append(node('span','plan-week-char',dayNames[w]));
        btn.append(node('small', 'plan-week-sub', subText));
        // A day that already holds records says so, so the week is a record of
        // what happened and not only of what was planned.
        const dayProgress = profile ? readProgress(profile.id, weekDates[w]) : null;
        const trained = Boolean(dayProgress && (dayProgress.setCount || dayProgress.sportNames?.length));
        btn.dataset.trained = String(trained);
        if (trained) btn.setAttribute('aria-label', btn.getAttribute('aria-label') + '，已训练');
        strip.append(btn);
      }

      const activeDate = weekDates[selectedWeekday];
      const active = resolveDayPlan(profile,customDays,activeDate,todayIso);
      const isToday = selectedWeekday === todayDow;
      get('plan-day-meta').textContent = [isToday?'':GymPlans.shortDate(activeDate),active.historyBasis||''].filter(Boolean).join(' · ');get('plan-day-meta').hidden=!get('plan-day-meta').textContent;
      get('plan-day-title').textContent = displayTitle(active.title);
      // Completion is stated from the records, never inferred from the plan.
      const progressLine = get('plan-day-progress');
      if (progressLine) {
        const dayProgress = profile ? readProgress(profile.id, activeDate) : null;
        const recorded = Boolean(dayProgress && (dayProgress.setCount || dayProgress.sportNames?.length));
        let text = '';
        if (recorded) {
          const status = planStatus(active, dayProgress, canonicalMove);
          const plannedTotal = active.isFreeDay ? 0 : status.moves.reduce((n, x) => n + (x.target ?? 0), 0);
          const done = status.moves.reduce((n, x) => n + Math.min(x.done, x.target ?? x.done), 0);
          if (plannedTotal > 0) text = status.complete ? `已完成 · 实际 ${dayProgress.setCount} 组` : `已完成 ${done} / ${plannedTotal} 组`;
          else text = `已记录 ${dayProgress.setCount} 组`;
          if (dayProgress.sportNames?.length) text += ` · 其它运动 ${dayProgress.sportNames.length} 项`;
        }
        progressLine.textContent = text;
        progressLine.hidden = !text;
      }
      const dayNote = active.isFreeDay ? '' : (active.note ?? '');
      get('plan-day-note').textContent = dayNote;
      get('plan-day-note').closest('details').hidden = !dayNote;

      get('plan-edit-day').disabled = !canRecord();

      const movesBox = get('plan-moves-list');
      movesBox.replaceChildren();
      if (!active.isFreeDay && active.moves.length) {
        for(const move of active.moves)appendMoveCard(movesBox,move);
      } else if (active.isFreeDay) {
        movesBox.append(node('p', 'journal-history-meta', '今天不排固定任务，按自己的节奏来。'));
      } else {
        movesBox.append(node('p', 'journal-history-meta', '这一天还没排动作。'));
      }

      const quickBox = get('plan-quick-actions');
      quickBox.replaceChildren();
      quickBox.hidden = !(canRecord() && selectedWeekday !== todayDow);
      if (canRecord() && selectedWeekday !== todayDow) {
        const more = node('details', 'plan-more-actions');
        more.append(node('summary', null, '更多操作'));
        const apply = node('button', 'journal-quiet', '用于今天');
        apply.setAttribute('aria-label', '应用' + dayNames[selectedWeekday] + '当前课表到今日');
        apply.type = 'button'; apply.id = 'plan-apply-today';
        const actorId = profile?.id, today = localDate(), day = cloneDay(getDayPlan(profile, customDays, selectedWeekday));
        apply.addEventListener('click', () => onApplyToday?.({ actorId, today, sourceDate: activeDate, day }));
        more.append(apply);
        quickBox.append(more);
      }

      get('plan-reset-template').hidden = !week.isCustom || !canRecord();
    }

    get('plan-week-strip').addEventListener('click', event => {
      const btn = event.target.closest('[data-weekday]');
      if (!btn) return;
      const next = Number(btn.dataset.weekday);
      const delta = next > selectedWeekday ? 1 : next < selectedWeekday ? -1 : 0;
      selectedWeekday = next;
      followToday=selectedWeekday===weekdayNumber(localDate());
      render();
      GymCatalog.animateSlide?.(get('plan-day-body'), delta);
    });
    // One owner for the whole day card: the weekday strip, the body and the move list page dates together.
    GymCatalog.attachSwipe?.(get('plan-week-strip').closest('.plan-day-card'), {
      canStart: event => !event.target.closest('a, input, select, textarea'),
      canHorizontal: dx => (dx < 0 && selectedWeekday < 7) || (dx > 0 && selectedWeekday > 1),
      onHorizontal: stepDay,
    });
    get('plan-edit-day').addEventListener('click', openEditor);
    let initialEdit='',closingEditor=false;
    const editSignature=()=>JSON.stringify([get('plan-edit-title').value,get('plan-edit-category').value,get('plan-edit-note').value,get('plan-edit-freeday').checked,editingMoves]);
    async function requestEditorClose(){
      const editor=get('plan-editor');if(!editor.open||saving||closingEditor)return;
      if(editSignature()===initialEdit){editor.close();return;}
      const signature=editSignature(),ctx=editorContext;closingEditor=true;
      try{if(await window.EasyInteraction.confirm('放弃尚未保存的计划修改？')&&editor.open&&editorContext===ctx&&editSignature()===signature)editor.close();}finally{closingEditor=false;}
    }
    get('plan-close-editor').addEventListener('click',requestEditorClose);
    get('plan-editor').addEventListener('cancel',e=>{e.preventDefault();void requestEditorClose();});
    get('plan-editor').requestCloseSafely=requestEditorClose;
    get('plan-edit-category').addEventListener('change', () => { categoryManual = true; });
    get('plan-edit-title').addEventListener('input', syncInferredCategory);
    get('plan-edit-freeday').addEventListener('change', () => { renderEditMoves(); syncInferredCategory(); });
    get('plan-edit-add-move').addEventListener('change', () => {
      const select = get('plan-edit-add-move');
      const id = select.value;
      const group = get('plan-edit-add-group').value || 'shared';
      const item = allMovements().find(entry => entry.id === id);
      if (!item||editingMoves.some(m=>canonicalMove(m.id)===canonicalMove(id)))return;
      editingMoves.push({ id: item.id, name: item.name, target: '3 组 × 12 次', targetSets:3, group });
      refreshAddOptions();renderEditMoves();
      syncInferredCategory();
    });
    get('plan-edit-moves').addEventListener('input', event => {
      const si=event.target.dataset.editSetsIdx;if(si!=null&&editingMoves[si]){const m=editingMoves[si],v=String(m.target??'').replace(/^\d+\s*组\s*[×xX·]?\s*/,''),n=event.target.valueAsNumber;m.targetSets=Number.isInteger(n)&&n>=1&&n<=99?n:null;m.target=m.targetSets!=null?m.targetSets+' 组'+(v?' × '+v:''):v;return;}
      const idx = event.target.dataset.editMoveIdx;
      if (idx != null && editingMoves[idx]) {const m=editingMoves[idx],n=targetSets(m),v=event.target.value.trim();m.target=n!=null?n+' 组'+(v?' × '+v:''):v;}
    });
    get('plan-edit-moves').addEventListener('click', event => {
      const idx = event.target.dataset.removeMoveIdx;
      if (idx == null) return;
      editingMoves.splice(Number(idx), 1);
      refreshAddOptions();renderEditMoves();
      syncInferredCategory();
    });
    get('plan-editor-form').addEventListener('submit', async event => {
      event.preventDefault();
      if (saving) return;
      const profile = person();
      if (!profile || !canRecord()) return;
      saving = true;
      get('plan-save-day').disabled = true;
      const isFreeDay = get('plan-edit-freeday').checked;
      const dayPayload = {
        title: get('plan-edit-title').value.trim(),
        category: isFreeDay ? '休息' : get('plan-edit-category').value,
        note: get('plan-edit-note').value.trim(),
        moves: isFreeDay ? [] : editingMoves.map(m => ({ ...m, targetSets:targetSets(m),target:formatTarget(m).trim() })),
        isFreeDay,
      };
      const ctx=editorContext;
      const ok=ctx&&profile.id===ctx.profileId?await saveCustomDay(ctx.profileId,ctx.weekday,dayPayload,get('plan-editor-feedback'),ctx.expected):false;
      if(!ctx||profile.id!==ctx.profileId)get('plan-editor-feedback').textContent='训练人已切换，请重新打开编辑。';
      saving = false;
      get('plan-save-day').disabled = false;
      if (ok) {
        get('plan-editor').close();
        render();
      }
    });
    get('plan-reset-day').addEventListener('click',async()=>{
      const ctx=editorContext,profile=person();if(!ctx||!profile||profile.id!==ctx.profileId||!canRecord()||saving)return;
      if(!await window.EasyInteraction.confirm('恢复这一天的推荐计划？其他日期不变。'))return;
      saving=true;try{const ok=await saveCustomDay(ctx.profileId,ctx.weekday,null,get('plan-editor-feedback'),ctx.expected);if(ok){get('plan-editor').close();render();}}finally{saving=false;}
    });
    get('plan-reset-template').addEventListener('click', async () => {
      const profile = person();
      if (!profile || !canRecord() || saving) return;
      if(!await window.EasyInteraction.confirm('恢复当前训练人的整周推荐计划？不会删除训练历史。'))return;
      const expected=JSON.stringify(readCustomDays(profile.id));
      saving=true;try{const ok=await resetCustomPlan(profile.id,expected,get('plan-editor-feedback'));if(ok){get('plan-editor').close();render();}}finally{saving=false;}
    });

    return { render, capture(){return {selectedWeekday,followToday};},restore(s){if(!s)return;followToday=s.followToday!==false;selectedWeekday=followToday?weekdayNumber(localDate()):Math.max(1,Math.min(7,Number(s.selectedWeekday)||weekdayNumber(localDate())));render();} };
  }

  window.GymPlans = { mount, getDayPlan, weekdayNumber, currentWeekDates, dayNames, profileTemplateKey, localDate, shortDate, displayTitle, targetSets, formatTarget, inferCategory, planStatus, getWeekPlan, recordPlanTransition, resolveDayPlan };
})();
