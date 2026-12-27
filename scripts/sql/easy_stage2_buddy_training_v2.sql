-- ISOLATED ADDITIVE DRAFT; no deployment, no legacy definitions/tables changed.
-- Requires the existing Stage2 V1 + V4 canonical sync. New public functions are
-- exact capability-gated, authenticated only, and reuse mutual pair locks.
begin;
do $$begin
 if to_regprocedure('easy_stage2_private.authorize(uuid,uuid)') is null
 or to_regprocedure('easy_private.lite_partner_validate_set(jsonb)') is null
 or to_regclass('easy_stage2_private.authored') is null then raise exception 'STAGE2_FOUNDATION_REQUIRED';end if;
end$$;
create function easy_stage2_private.training_key(mid text) returns text
language sql immutable security invoker set search_path='' as $$ select case mid when 'equipment:eq-08' then 'preset:chest-supported-row' when 'equipment:eq-07' then 'preset:machine-curl' when 'equipment:eq-10' then 'preset:machine-chest-press' when 'equipment:eq-10b' then 'preset:chest-supported-row' when 'equipment:eq-42' then 'preset:chest-supported-row' when 'equipment:eq-44' then 'preset:lower-chest-fly' when 'equipment:eq-43' then 'preset:machine-chest-press' when 'equipment:eq-03b' then 'preset:seated-cable-row' when 'equipment:eq-03a-1' then 'preset:lat-pulldown' when 'equipment:eq-03a-2' then 'preset:lat-pulldown' when 'equipment:eq-13' then 'preset:chest-supported-row' when 'equipment:eq-17' then 'preset:machine-chest-press' when 'equipment:eq-22' then 'preset:lat-pulldown' when 'equipment:eq-23' then 'preset:lat-pulldown' when 'equipment:eq-26' then 'preset:leg-press' when 'equipment:eq-27' then 'preset:seated-cable-row' when 'equipment:eq-01' then 'preset:lat-pulldown' when 'equipment:eq-04' then 'preset:machine-lateral-raise' when 'equipment:eq-06' then 'preset:machine-lateral-raise' when 'equipment:eq-35' then 'preset:pec-deck-fly' when 'equipment:eq-34' then 'preset:machine-chest-press' when 'equipment:eq-29' then 'preset:bench-press' when 'equipment:eq-28' then 'preset:bench-press' when 'equipment:eq-36' then 'preset:machine-curl' when 'equipment:eq-33a' then 'preset:dumbbell-bench-press' when 'equipment:eq-11' then 'preset:machine-shoulder-press' when 'equipment:eq-41' then 'preset:lying-leg-curl' when 'equipment:eq-12' then 'preset:machine-calf-raise' when 'equipment:eq-16' then 'preset:machine-hip-thrust' when 'equipment:eq-37' then 'preset:hack-squat' else mid end $$;
create function easy_stage2_private.public_movement_name(mid text) returns text
language sql immutable security invoker set search_path='' as $$ select case easy_stage2_private.training_key(mid) when 'preset:bench-press' then '平板杠铃卧推' when 'preset:chest-supported-row' then '胸托划船' when 'preset:machine-chest-press' then '坐姿器械推胸' when 'preset:machine-curl' then '器械弯举' when 'preset:machine-lateral-raise' then '器械侧平举' when 'preset:leg-press' then '倒蹬' when 'preset:barbell-curl' then '杠铃弯举' when 'preset:hammer-curl' then '哑铃锤式弯举' when 'preset:dumbbell-extension' then '哑铃颈后臂屈伸' when 'preset:dumbbell-shoulder-press' then '坐姿哑铃推肩' when 'preset:dumbbell-curl' then '哑铃弯举' when 'preset:dumbbell-bench-press' then '平板哑铃卧推' when 'preset:dumbbell-incline-press' then '上斜哑铃卧推' when 'preset:dumbbell-row' then '单臂哑铃划船' when 'preset:dumbbell-lateral-raise' then '哑铃侧平举' when 'preset:goblet-squat' then '哑铃高脚杯深蹲' when 'preset:dumbbell-romanian-deadlift' then '哑铃罗马尼亚硬拉' when 'preset:leg-extension' then '坐姿腿屈伸' when 'preset:seated-leg-curl' then '坐姿腿弯举' when 'preset:pec-deck-fly' then '器械夹胸' when 'preset:lower-chest-fly' then '坐姿器械下胸飞鸟' when 'preset:machine-reverse-fly' then '反向飞鸟' when 'preset:barbell-row' then '杠铃俯身划船' when 'preset:barbell-overhead-press' then '杠铃推举' when 'preset:cable-fly' then '飞鸟夹胸' when 'preset:lat-pulldown' then '高位下拉' when 'preset:seated-cable-row' then '坐姿绳索划船' when 'preset:cable-lateral-raise' then '绳索侧平举' when 'preset:triceps-pushdown' then '绳索下压' when 'preset:face-pull' then '绳索面拉' when 'preset:pull-up' then '引体向上' when 'preset:assisted-pull-up' then '辅助引体向上' when 'preset:assisted-dip' then '辅助双杠臂屈伸' when 'preset:hip-adduction' then '坐姿髋内收' when 'preset:hip-abduction' then '坐姿髋外展' when 'preset:smith-squat' then '史密斯深蹲' when 'preset:smith-bench-press' then '史密斯卧推' when 'preset:smith-romanian-deadlift' then '史密斯罗马尼亚硬拉' when 'preset:dead-bug' then '死虫式' when 'preset:plank' then '平板支撑' when 'preset:bird-dog' then '鸟狗式' when 'preset:core-training' then '核心训练' when 'preset:hanging-leg-raise' then '悬垂举腿' when 'preset:hanging-knee-raise' then '悬垂屈膝举腿' when 'preset:hanging-straight' then '悬垂直腿举腿' when 'preset:chin-up' then '反握引体向上' when 'preset:neutral-pull' then '对握引体向上' when 'preset:scapular-pull' then '肩胛引体向上' when 'preset:hang' then '静态悬垂' when 'preset:straight-pulldown' then '绳索直臂下压' when 'preset:one-cable-row' then '单臂绳索划船' when 'preset:one-pulldown' then '单臂高位下拉' when 'preset:low-fly' then '低位绳索夹胸' when 'preset:high-fly' then '高位绳索夹胸' when 'preset:reverse-cable' then '绳索反向飞鸟' when 'preset:front-cable' then '绳索前平举' when 'preset:cable-curl' then '绳索弯举' when 'preset:rope-curl' then '绳索锤式弯举' when 'preset:rope-extension' then '绳索过顶臂屈伸' when 'preset:cable-crunch' then '跪姿绳索卷腹' when 'preset:woodchop' then '绳索伐木' when 'preset:pallof' then '帕洛夫抗旋转推' when 'preset:kickback' then '绳索后踢腿' when 'preset:cable-abduction' then '绳索髋外展' when 'preset:smith-incline' then '史密斯上斜卧推' when 'preset:smith-press' then '史密斯推肩' when 'preset:smith-lunge' then '史密斯分腿蹲' when 'preset:smith-calf' then '史密斯提踵' when 'preset:prone-row' then '俯卧哑铃划船' when 'preset:db-reverse' then '哑铃反向飞鸟' when 'preset:wrist' then '哑铃腕弯举' when 'preset:reverse-wrist' then '哑铃反向腕弯举' when 'preset:deadlift' then '杠铃硬拉' when 'preset:push-up' then '俯卧撑' when 'preset:incline-push' then '上斜俯卧撑' when 'preset:squat' then '徒手深蹲' when 'preset:lunge' then '箭步蹲' when 'preset:bridge' then '自重臀桥' when 'preset:single-bridge' then '单腿臀桥' when 'preset:crunch' then '卷腹' when 'preset:reverse-crunch' then '反向卷腹' when 'preset:lying-raise' then '仰卧举腿' when 'preset:side-plank' then '侧平板支撑' when 'preset:farmers-walk' then '农夫行走' when 'preset:suitcase-carry' then '单侧负重行走' when 'preset:barbell-squat' then '杠铃深蹲' when 'preset:barbell-incline-press' then '上斜杠铃卧推' when 'preset:barbell-hip-thrust' then '杠铃臀推' when 'preset:barbell-romanian-deadlift' then '杠铃罗马尼亚硬拉' when 'preset:machine-hip-thrust' then '器械臀桥' when 'preset:hack-squat' then '哈克深蹲' when 'preset:lying-leg-curl' then '俯卧腿弯举' when 'preset:machine-calf-raise' then '器械提踵' when 'preset:machine-shoulder-press' then '器械推肩' when 'preset:dumbbell-fly' then '哑铃飞鸟' when 'preset:dumbbell-bulgarian-split-squat' then '哑铃保加利亚分腿蹲' when 'preset:dips' then '双杠臂屈伸' when 'equipment:eq-09' then '器械举腿' when 'equipment:eq-02' then '器械过顶臂屈伸' when 'equipment:eq-24' then '宽握高位下拉' when 'equipment:eq-25' then 'T 杠划船' when 'equipment:eq-38' then '腰带深蹲' when 'equipment:eq-18' then '臀部深蹲' when 'equipment:eq-33b' then '牧师凳弯举' else null end $$;
create function easy_stage2_private.station_supports(station text,movement text) returns boolean
language sql immutable security invoker set search_path='' as $$ select case station
 when 'eq-09' then easy_stage2_private.training_key(movement) in ('equipment:eq-09')
 when 'eq-08' then easy_stage2_private.training_key(movement) in ('preset:chest-supported-row')
 when 'eq-07' then easy_stage2_private.training_key(movement) in ('preset:machine-curl')
 when 'eq-10' then easy_stage2_private.training_key(movement) in ('preset:machine-chest-press')
 when 'eq-10b' then easy_stage2_private.training_key(movement) in ('preset:chest-supported-row')
 when 'eq-11' then easy_stage2_private.training_key(movement) in ('preset:machine-shoulder-press')
 when 'eq-41' then easy_stage2_private.training_key(movement) in ('preset:lying-leg-curl')
 when 'eq-42' then easy_stage2_private.training_key(movement) in ('preset:chest-supported-row')
 when 'eq-44' then easy_stage2_private.training_key(movement) in ('preset:lower-chest-fly')
 when 'eq-43' then easy_stage2_private.training_key(movement) in ('preset:machine-chest-press')
 when 'eq-02' then easy_stage2_private.training_key(movement) in ('equipment:eq-02')
 when 'eq-12' then easy_stage2_private.training_key(movement) in ('preset:machine-calf-raise')
 when 'eq-03b' then easy_stage2_private.training_key(movement) in ('preset:seated-cable-row')
 when 'eq-03a-1' then easy_stage2_private.training_key(movement) in ('preset:lat-pulldown')
 when 'eq-03a-2' then easy_stage2_private.training_key(movement) in ('preset:lat-pulldown')
 when 'eq-03d' then easy_stage2_private.training_key(movement) in ('preset:cable-abduction','preset:cable-crunch','preset:cable-curl','preset:cable-fly','preset:cable-lateral-raise','preset:chin-up','preset:face-pull','preset:front-cable','preset:hang','preset:hanging-knee-raise','preset:hanging-leg-raise','preset:hanging-straight','preset:high-fly','preset:kickback','preset:low-fly','preset:neutral-pull','preset:one-cable-row','preset:one-pulldown','preset:pallof','preset:pull-up','preset:reverse-cable','preset:rope-curl','preset:rope-extension','preset:scapular-pull','preset:straight-pulldown','preset:triceps-pushdown','preset:woodchop')
 when 'eq-13' then easy_stage2_private.training_key(movement) in ('preset:chest-supported-row')
 when 'eq-14' then easy_stage2_private.training_key(movement) in ('preset:assisted-dip','preset:assisted-pull-up')
 when 'eq-15' then easy_stage2_private.training_key(movement) in ('preset:leg-extension','preset:seated-leg-curl')
 when 'eq-17' then easy_stage2_private.training_key(movement) in ('preset:machine-chest-press')
 when 'eq-21' then easy_stage2_private.training_key(movement) in ('preset:hip-abduction','preset:hip-adduction')
 when 'eq-22' then easy_stage2_private.training_key(movement) in ('preset:lat-pulldown')
 when 'eq-24' then easy_stage2_private.training_key(movement) in ('equipment:eq-24')
 when 'eq-25' then easy_stage2_private.training_key(movement) in ('equipment:eq-25')
 when 'eq-23' then easy_stage2_private.training_key(movement) in ('preset:lat-pulldown')
 when 'eq-26' then easy_stage2_private.training_key(movement) in ('preset:leg-press')
 when 'eq-27' then easy_stage2_private.training_key(movement) in ('preset:seated-cable-row')
 when 'eq-20' then easy_stage2_private.training_key(movement) in ('preset:cable-abduction','preset:cable-crunch','preset:cable-curl','preset:cable-fly','preset:cable-lateral-raise','preset:face-pull','preset:front-cable','preset:high-fly','preset:kickback','preset:low-fly','preset:one-cable-row','preset:one-pulldown','preset:pallof','preset:reverse-cable','preset:rope-curl','preset:rope-extension','preset:straight-pulldown','preset:triceps-pushdown','preset:woodchop')
 when 'eq-01' then easy_stage2_private.training_key(movement) in ('preset:lat-pulldown')
 when 'eq-04' then easy_stage2_private.training_key(movement) in ('preset:machine-lateral-raise')
 when 'eq-05' then easy_stage2_private.training_key(movement) in ('preset:machine-reverse-fly','preset:pec-deck-fly')
 when 'eq-06' then easy_stage2_private.training_key(movement) in ('preset:machine-lateral-raise')
 when 'eq-38' then easy_stage2_private.training_key(movement) in ('equipment:eq-38')
 when 'eq-16' then easy_stage2_private.training_key(movement) in ('preset:machine-hip-thrust')
 when 'eq-18' then easy_stage2_private.training_key(movement) in ('equipment:eq-18')
 when 'eq-37' then easy_stage2_private.training_key(movement) in ('preset:hack-squat')
 when 'eq-35' then easy_stage2_private.training_key(movement) in ('preset:pec-deck-fly')
 when 'eq-34' then easy_stage2_private.training_key(movement) in ('preset:machine-chest-press')
 when 'eq-29' then easy_stage2_private.training_key(movement) in ('preset:bench-press')
 when 'eq-28' then easy_stage2_private.training_key(movement) in ('preset:bench-press')
 when 'eq-36' then easy_stage2_private.training_key(movement) in ('preset:machine-curl')
 when 'eq-31' then easy_stage2_private.training_key(movement) in ('preset:db-reverse','preset:dumbbell-bench-press','preset:dumbbell-curl','preset:dumbbell-extension','preset:dumbbell-incline-press','preset:dumbbell-lateral-raise','preset:dumbbell-romanian-deadlift','preset:dumbbell-row','preset:dumbbell-shoulder-press','preset:farmers-walk','preset:goblet-squat','preset:hammer-curl','preset:prone-row','preset:reverse-wrist','preset:suitcase-carry','preset:wrist')
 when 'eq-33a' then easy_stage2_private.training_key(movement) in ('preset:dumbbell-bench-press','preset:dumbbell-row','preset:incline-push')
 when 'eq-33b' then easy_stage2_private.training_key(movement) in ('equipment:eq-33b')
 when 'eq-33c' then easy_stage2_private.training_key(movement) in ('preset:db-reverse','preset:dumbbell-bench-press','preset:dumbbell-incline-press','preset:dumbbell-row','preset:dumbbell-shoulder-press','preset:prone-row')
 when 'eq-32' then easy_stage2_private.training_key(movement) in ('preset:barbell-curl','preset:barbell-overhead-press','preset:barbell-row','preset:deadlift')
 when 'eq-30b' then easy_stage2_private.training_key(movement) in ('preset:smith-bench-press','preset:smith-calf','preset:smith-incline','preset:smith-lunge','preset:smith-press','preset:smith-romanian-deadlift','preset:smith-squat')
 when 'eq-30a' then easy_stage2_private.training_key(movement) in ('preset:smith-bench-press','preset:smith-calf','preset:smith-incline','preset:smith-lunge','preset:smith-press','preset:smith-romanian-deadlift','preset:smith-squat')
 else false end $$;

-- Mirror client loadContextOf; never infer a machine from a movement name.
create function easy_stage2_private.checked_load_context(p jsonb) returns text
language sql immutable security invoker set search_path='' as $$
 select case when coalesce(p->>'equipmentId','')<>'' then null
 when p->>'loadContext'='standard-free-weight' and
 ((p->>'movementId'=any(array['preset:bench-press','preset:barbell-curl','preset:barbell-row','preset:barbell-overhead-press','preset:deadlift','preset:barbell-squat','preset:barbell-incline-press','preset:barbell-hip-thrust','preset:barbell-romanian-deadlift']) and p->>'mode' in ('total','plates','bar'))
 or (p->>'movementId'=any(array['preset:hammer-curl','preset:dumbbell-extension','preset:dumbbell-shoulder-press','preset:dumbbell-curl','preset:dumbbell-bench-press','preset:dumbbell-incline-press','preset:dumbbell-row','preset:dumbbell-lateral-raise','preset:goblet-squat','preset:dumbbell-romanian-deadlift','preset:prone-row','preset:db-reverse','preset:wrist','preset:reverse-wrist','preset:farmers-walk','preset:suitcase-carry','preset:dumbbell-fly','preset:dumbbell-bulgarian-split-squat']) and p->>'mode'='dumbbell')) then 'standard-free-weight'
 when jsonb_typeof(p->'loadContext')='string' and p->>'loadContext' like 'machine:%'
 and char_length(substr(p->>'loadContext',9)) between 1 and 40
 and btrim(substr(p->>'loadContext',9))=substr(p->>'loadContext',9)
 and (p->>'loadContext') !~ '[[:cntrl:]]' and p->>'mode'<>'body' then p->>'loadContext'
 else null end
$$;
create function easy_stage2_private.validate_training_set(p jsonb) returns jsonb
language plpgsql immutable security invoker set search_path='' as $$
declare base jsonb;
begin
 if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>8192
  or not(p ?& array['planIntentVersion','planSlotId']) or p->'planIntentVersion' is distinct from '1'::jsonb
  or jsonb_typeof(p->'planSlotId') not in('string','null') or char_length(p->>'planSlotId')>1024
 then raise exception 'INVALID_LITE_SET_FIELDS' using errcode='22023';end if;
 base:=easy_private.lite_partner_validate_set(p-array['planIntentVersion','planSlotId','loadContext']);
 if p?'loadContext' and (jsonb_typeof(p->'loadContext') is distinct from 'string' or easy_stage2_private.checked_load_context(p) is null)
  then raise exception 'INVALID_LITE_LOAD_CONTEXT' using errcode='22023';end if;
 return p;
end$$;
create function easy_stage2_private.training_move_name(target uuid,mid text) returns text
language sql stable security invoker set search_path='' as $$
 select coalesce(easy_stage2_private.public_movement_name(mid),
   (select r.value->>'name' from easy_private.lite_sync_rows r where r.owner_id=target and r.kind='movement' and not r.deleted and r.item_id=mid and mid like 'custom:%'))
$$;

-- Resolve only recipient's actually synced active scheme, valid pre-scheduled
-- predecessor and durable today overrides. Unknown/malformed state fails closed.
create function easy_stage2_private.today_slots(target uuid,today date)
returns table(slot text, movement jsonb)
language plpgsql stable security invoker set search_path='' as $$
declare scheme jsonb;profile jsonb;state jsonb;choice jsonb;weekday integer:=extract(isodow from today);
 task jsonb;m jsonb;metadata jsonb;id text;actual text;label text;key text;depth integer:=0;
 seen text[]:='{}'; visited text[]:='{}';
begin
 select r.value into profile from easy_private.lite_sync_rows r where r.owner_id=target and r.kind='profile' and not r.deleted and r.item_id=target::text;
 if profile is null then return;end if;
 select r.value into scheme from easy_private.lite_sync_rows r where r.owner_id=target and r.kind='scheme' and not r.deleted
  and r.value->>'entryType'='planScheme' and r.value->>'profileId'=target::text and r.value->'archived' is distinct from 'true'::jsonb
 order by (r.value->'active'='true'::jsonb) desc nulls last,r.value->>'updatedAt' desc nulls last,r.item_id limit 1;
 while scheme is not null and scheme->>'weekStart'>today::text and scheme->>'previousSchemeId' is not null loop
  depth:=depth+1;
  if depth>20 or scheme->>'id'=any(visited) then return;end if;
  visited:=array_append(visited,scheme->>'id');
  select r.value into scheme from easy_private.lite_sync_rows r where r.owner_id=target and r.kind='scheme' and not r.deleted and r.value->>'profileId'=target::text
   and r.value->>'entryType'='planScheme' and r.item_id=scheme->>'previousSchemeId';
 end loop;
 if scheme is null then return;end if;
 state:=profile->'dayPlanState';
 if state is not null and state->>'day'=today::text then
  if jsonb_typeof(state->'choices') is distinct from 'array' then return;end if;
  if (select count(*) from jsonb_array_elements(state->'choices') c where c->>'schemeId'=scheme->>'id')>1 then return;end if;
  select c into choice from jsonb_array_elements(state->'choices') c where c->>'schemeId'=scheme->>'id';
  if choice is not null then
   if jsonb_typeof(choice->'slots') is distinct from 'array' then return;end if;
   if choice->'overrideWeekday' is distinct from 'null'::jsonb then
    if jsonb_typeof(choice->'overrideWeekday') is distinct from 'number' or choice->>'overrideWeekday' !~ '^[1-7]$' then return;end if;
    weekday:=(choice->>'overrideWeekday')::integer;
   end if;
  end if;
 end if;
 task:=scheme->'days'->weekday::text;
 if task->'isFreeDay'='true'::jsonb or jsonb_typeof(task->'moves') is distinct from 'array' then return;end if;
 for m in select value from jsonb_array_elements(task->'moves') limit 100 loop
  id:=m->>'id';key:=easy_stage2_private.training_key(id);
  if key is null or key=any(seen) then continue;end if;
  seen:=array_append(seen,key);
  slot:='['||to_json(scheme->>'id')::text||','||weekday::text||','||to_json(id)::text||']';
  if char_length(slot)>1024 then continue;end if;
  metadata:=null;
  if choice is not null then
   if (select count(*) from jsonb_array_elements(choice->'slots') x where x->>'planSlotId'=slot)>1 then continue;end if;
   select x into metadata from jsonb_array_elements(choice->'slots') x where x->>'planSlotId'=slot;
   if metadata is not null and metadata->'skipped' is distinct from 'false'::jsonb then continue;end if;
  end if;
  actual:=coalesce(nullif(metadata->>'alternativeId',''),id);
  label:=easy_stage2_private.training_move_name(target,actual);if label is null then continue;end if;
  movement:=jsonb_build_object('movementId',actual,'name',left(case when actual=id then coalesce(nullif(m->>'name',''),label) else label end,100),
    'target',left(coalesce(m->>'target',''),150),
    'pointId',case when easy_stage2_private.station_supports(m->>'pointId',actual) then m->>'pointId' else '' end);
  return next;
 end loop;
end$$;

-- No known load context = no prior. A plan's explicit station can narrow the
-- query; otherwise multiple confirmed historical contexts/modes/side counts
-- are ambiguous. Pending/estimated and warm-up groups are never suggestions.
create function easy_stage2_private.previous_confirmed(target uuid,today date,move jsonb) returns jsonb
language sql stable security invoker set search_path='' as $$
 with eligible as (
 select r.value v,r.item_id,
  case when coalesce(r.value->>'equipmentId','')<>'' and easy_stage2_private.station_supports(r.value->>'equipmentId',r.value->>'movementId')
    then 'equipment:'||(r.value->>'equipmentId')
   when coalesce(r.value->>'equipmentId','')='' and easy_stage2_private.checked_load_context(r.value) is not null
    then 'context:'||easy_stage2_private.checked_load_context(r.value) end context
 from easy_private.lite_sync_rows r where r.owner_id=target and r.kind='set' and not r.deleted
 and r.value->>'profileId'=target::text and r.value->>'day'<today::text
 and easy_stage2_private.training_key(r.value->>'movementId')=easy_stage2_private.training_key(move->>'movementId')
 and r.value->>'setType' is distinct from 'warmup'
 and coalesce(r.value->>'note','') !~ '待确认|待补|估计|待核|回忆'
 and r.value->>'mode' in('total','plates','dumbbell','assisted')
 and case when jsonb_typeof(r.value->'weight')='number' then (r.value->>'weight')::numeric>=0 and (r.value->>'weight')::numeric<=1.7976931348623157e308::numeric else false end
 and case when jsonb_typeof(r.value->'reps')='number' then (r.value->>'reps')::numeric>0 and (r.value->>'reps')::numeric<=9007199254740991 and trunc((r.value->>'reps')::numeric)=(r.value->>'reps')::numeric else false end
 and jsonb_typeof(r.value->'equipmentId')='string' and jsonb_typeof(r.value->'perSide')='boolean'
 ), candidate as (
 select * from eligible where context is not null and (move->>'pointId'='' or context='equipment:'||(move->>'pointId'))
 ), single_scale as (
 select 1 from candidate having count(distinct jsonb_build_array(context,v->'mode',v->'perSide'))=1
 )
 select jsonb_build_object('weight',c.v->'weight','reps',c.v->'reps','mode',c.v->'mode','equipmentId',c.v->'equipmentId','perSide',c.v->'perSide',
   'loadContext',easy_stage2_private.checked_load_context(c.v))
 from candidate c cross join single_scale
 order by c.v->>'day' desc,c.v->>'createdAt' desc,c.item_id desc limit 1
$$;
create function public.easy_stage2_buddy_training_capability() returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_stage2_private.actor();begin return jsonb_build_object('owner_id',u,'version',2);end$$;

create function public.easy_stage2_buddy_today_v2(p_owner uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_stage2_private.actor();today date:=(now() at time zone 'Asia/Shanghai')::date;
 result jsonb;mine jsonb;
begin
 perform easy_stage2_private.authorize(u,p_owner);
 select coalesce(jsonb_agg((s.movement-'pointId')||jsonb_build_object('planSlotId',s.slot,'previous',easy_stage2_private.previous_confirmed(p_owner,today,s.movement))),'[]'::jsonb)
 into result from easy_stage2_private.today_slots(p_owner,today) s;
 -- Only caller's still-authored rows, not owner/other buddy sets. An owner
 -- modification changes revision and ends helper edit access for that row.
 select coalesce(jsonb_agg(jsonb_build_object('id',r.item_id,'revision',r.revision::text,
   'movementId',r.value->>'movementId','name',r.value->>'movementName','weight',r.value->'weight','reps',r.value->'reps','mode',r.value->'mode',
   'equipmentId',r.value->'equipmentId','perSide',r.value->'perSide') order by r.revision),'[]'::jsonb) into mine
 from (select s.* from easy_private.lite_sync_rows s join easy_stage2_private.authored a on a.owner_id=s.owner_id and a.item_id=s.item_id
  and a.revision=s.revision where s.owner_id=p_owner and a.actor_id=u and s.kind='set' and not s.deleted and s.value->>'day'=today::text limit 200) r;
 return jsonb_build_object('owner_id',p_owner,'actor_id',u,'day',today::text,'plan',result,'mine',mine);
end $$;


create function public.easy_stage2_buddy_submit_v2(p_owner uuid,p_client_id text,p_set jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_stage2_private.actor();h easy_private.lite_sync_heads%rowtype;old easy_stage2_private.receipts%rowtype;
 payload jsonb;d bytea;item text;rev bigint;stamp text;planned jsonb;today text:=(now() at time zone 'Asia/Shanghai')::date::text;begin
 perform easy_stage2_private.authorize(u,p_owner);
 if p_client_id is null or p_client_id !~ '^[A-Za-z0-9:_-]{1,128}$' then raise exception 'INVALID_LITE_CLIENT_ID';end if;
 payload:=easy_stage2_private.validate_training_set(p_set);
 d:=sha256(convert_to(jsonb_build_object('kind','create','payload',payload)::text,'UTF8'));
 select * into old from easy_stage2_private.receipts where actor_id=u and owner_id=p_owner and client_id=p_client_id;
 if found then
  if old.digest<>d then raise exception 'LITE_CLIENT_ID_CONFLICT';end if;
  return jsonb_build_object('owner_id',p_owner,'entry_id',old.item_id,'duplicate',true);
 end if;
 -- Existing recipient custom IDs or public definitions only: no catalogue writes.
 if easy_stage2_private.training_move_name(p_owner,payload->>'movementId') is null
  or (payload->>'movementId' like 'custom:%' and easy_stage2_private.training_move_name(p_owner,payload->>'movementId')<>payload->>'movementName')
 then raise exception 'INVALID_LITE_MOVEMENT' using errcode='22023';end if;
 if payload->>'day'<>today then raise exception 'STAGE2_TODAY_ONLY';end if;
 if payload->'planSlotId' is distinct from 'null'::jsonb then
  select s.movement into planned from easy_stage2_private.today_slots(p_owner,today::date) s where s.slot=payload->>'planSlotId';
  if planned is null or easy_stage2_private.training_key(planned->>'movementId')<>easy_stage2_private.training_key(payload->>'movementId')
   then raise exception 'STAGE2_PLAN_CHANGED' using errcode='22023';end if;
 end if;
 -- Never let an unrelated helper's gym become the recipient's station.
 -- A physical ID is legal only if today's exact recipient plan specifies it.
 if coalesce(payload->>'equipmentId','')<>'' and (planned is null or planned->>'pointId'<>payload->>'equipmentId'
  or not easy_stage2_private.station_supports(payload->>'equipmentId',payload->>'movementId'))
 then raise exception 'INVALID_LITE_EQUIPMENT' using errcode='22023';end if;
 if (select count(*) from easy_stage2_private.receipts where owner_id=p_owner and actor_id=u and created_at>clock_timestamp()-interval '1 day')>=500 then raise exception 'STAGE2_RECORD_LIMIT';end if;
 select * into strict h from easy_private.lite_sync_heads where owner_id=p_owner;
 item:='lite-partner:'||gen_random_uuid()::text;rev:=h.revision+1;stamp:=to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 payload:=payload||jsonb_build_object('id',item,'profileId',h.profile_id,'createdAt',stamp,'updatedAt',stamp);
 perform easy_private.lite_sync_validate_change(jsonb_build_object('kind','set','id',item,'expected','0','deleted',false,'value',payload),p_owner,h.profile_id);
 insert into easy_private.lite_sync_rows(owner_id,kind,item_id,revision,deleted,value) values(p_owner,'set',item,rev,false,payload);
 update easy_private.lite_sync_heads set revision=rev where owner_id=p_owner;
 insert into easy_stage2_private.authored values(p_owner,u,item,rev);
 insert into easy_stage2_private.receipts(actor_id,owner_id,client_id,digest,item_id,revision) values(u,p_owner,p_client_id,d,item,rev);
 return jsonb_build_object('owner_id',p_owner,'entry_id',item,'duplicate',false);
end $$;


create function public.easy_stage2_buddy_edit_v2(p_owner uuid,p_item text,p_expected text,p_client_id text,p_weight numeric,p_reps numeric) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_stage2_private.actor();r easy_private.lite_sync_rows%rowtype;h easy_private.lite_sync_heads%rowtype;
 old easy_stage2_private.receipts%rowtype;payload jsonb;d bytea;rev bigint;stamp text;begin
 perform easy_stage2_private.authorize(u,p_owner);
 if p_item is null or p_item !~ '^lite-partner:[0-9a-f-]{36}$' or p_expected is null or p_expected !~ '^[1-9][0-9]{0,18}$' or p_client_id is null or p_client_id !~ '^[A-Za-z0-9:_-]{1,128}$'
 then raise exception 'INVALID_LITE_CLIENT_ID';end if;
 d:=sha256(convert_to(jsonb_build_object('kind','edit','item',p_item,'expected',p_expected,'weight',p_weight,'reps',p_reps)::text,'UTF8'));
 select * into old from easy_stage2_private.receipts where actor_id=u and owner_id=p_owner and client_id=p_client_id;
 if found then
  if old.digest<>d then raise exception 'LITE_CLIENT_ID_CONFLICT';end if;
  return jsonb_build_object('owner_id',p_owner,'entry_id',old.item_id,'revision',old.revision::text,'duplicate',true);
 end if;
 if (select count(*) from easy_stage2_private.receipts where owner_id=p_owner and actor_id=u and created_at>clock_timestamp()-interval '1 day')>=500 then raise exception 'STAGE2_RECORD_LIMIT';end if;
 select s.* into r from easy_private.lite_sync_rows s join easy_stage2_private.authored a on a.owner_id=s.owner_id and a.item_id=s.item_id
 and a.revision=s.revision where s.owner_id=p_owner and a.actor_id=u and s.kind='set' and not s.deleted and s.item_id=p_item
 and s.revision=p_expected::bigint and s.value->>'day'=(now() at time zone 'Asia/Shanghai')::date::text;
 if not found then raise exception 'PARTNER_NOT_AUTHORIZED' using errcode='42501';end if;
 payload:=(r.value-array['id','profileId','createdAt','updatedAt'])||jsonb_build_object('weight',p_weight,'reps',p_reps);
 if payload?'planIntentVersion' then
  payload:=easy_stage2_private.validate_training_set(payload);
 else
  payload:=easy_private.lite_partner_validate_set(payload);
 end if;
 select * into strict h from easy_private.lite_sync_heads where owner_id=p_owner;
 rev:=h.revision+1;stamp:=to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 payload:=payload||jsonb_build_object('id',p_item,'profileId',h.profile_id,'createdAt',r.value->'createdAt','updatedAt',stamp);
 perform easy_private.lite_sync_validate_change(jsonb_build_object('kind','set','id',p_item,'expected',p_expected,'deleted',false,'value',payload),p_owner,h.profile_id);
 update easy_private.lite_sync_rows set revision=rev,value=payload,updated_at=clock_timestamp() where owner_id=p_owner and kind='set' and item_id=p_item;
 update easy_private.lite_sync_heads set revision=rev where owner_id=p_owner;
 update easy_stage2_private.authored set revision=rev where owner_id=p_owner and item_id=p_item;
 insert into easy_stage2_private.receipts(actor_id,owner_id,client_id,digest,item_id,revision) values(u,p_owner,p_client_id,d,p_item,rev);
 return jsonb_build_object('owner_id',p_owner,'entry_id',p_item,'revision',rev::text,'duplicate',false);
end $$;

-- New entry points only; preserve every existing ACL/definition.
revoke all on function easy_stage2_private.training_key(text) from public,anon,authenticated,service_role;
revoke all on function easy_stage2_private.public_movement_name(text) from public,anon,authenticated,service_role;
revoke all on function easy_stage2_private.station_supports(text,text) from public,anon,authenticated,service_role;
revoke all on function easy_stage2_private.checked_load_context(jsonb) from public,anon,authenticated,service_role;
revoke all on function easy_stage2_private.validate_training_set(jsonb) from public,anon,authenticated,service_role;
revoke all on function easy_stage2_private.training_move_name(uuid,text) from public,anon,authenticated,service_role;
revoke all on function easy_stage2_private.today_slots(uuid,date) from public,anon,authenticated,service_role;
revoke all on function easy_stage2_private.previous_confirmed(uuid,date,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.easy_stage2_buddy_training_capability(),public.easy_stage2_buddy_today_v2(uuid),public.easy_stage2_buddy_submit_v2(uuid,text,jsonb),public.easy_stage2_buddy_edit_v2(uuid,text,text,text,numeric,numeric) from public,anon,authenticated,service_role;
grant execute on function public.easy_stage2_buddy_training_capability(),public.easy_stage2_buddy_today_v2(uuid),public.easy_stage2_buddy_submit_v2(uuid,text,jsonb),public.easy_stage2_buddy_edit_v2(uuid,text,text,text,numeric,numeric) to authenticated;
commit;
