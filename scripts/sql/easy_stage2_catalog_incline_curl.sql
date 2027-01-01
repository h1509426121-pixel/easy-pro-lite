-- Catalogue-only addition of the incline dumbbell curl. No aliases, data
-- migration, grants or permissions change. Preserve existing function OIDs.
begin;
do $$begin
 if not coalesce((select md5(prosrc) from pg_proc where oid=to_regprocedure('easy_stage2_private.public_movement_name(text)')) in ('d619eb948d287dfc0b1aca8409236181','c5776c82434fd5387554a522e84fcfa8'), false)
 or not coalesce((select md5(prosrc) from pg_proc where oid=to_regprocedure('easy_stage2_private.station_supports(text,text)')) in ('a8d295e07d04167d0774f7fbfdf67469','d602a7041e69ca26ab4014b71a2e16e3'), false)
 or not coalesce((select md5(prosrc) from pg_proc where oid=to_regprocedure('easy_stage2_private.checked_load_context(jsonb)')) in ('0f06ddb4613c52ee949d1da40e8f9b19','b0a6183fc506da55891a03d9cfb85dcc'), false)
 or (select md5(prosrc) from pg_proc where oid=to_regprocedure('easy_stage2_private.training_key(text)')) is distinct from '7d8a3e86ba011d697315910ecb021c02' then raise exception 'STAGE2_CATALOG_BASELINE_MISMATCH'; end if;
end$$;
create or replace function easy_stage2_private.public_movement_name(mid text) returns text
language sql immutable security invoker set search_path='' as $$ select case easy_stage2_private.training_key(mid) when 'preset:bench-press' then '平板杠铃卧推' when 'preset:chest-supported-row' then '胸托划船' when 'preset:machine-chest-press' then '坐姿器械推胸' when 'preset:machine-curl' then '器械弯举' when 'preset:machine-lateral-raise' then '器械侧平举' when 'preset:leg-press' then '倒蹬' when 'preset:barbell-curl' then '杠铃弯举' when 'preset:hammer-curl' then '哑铃锤式弯举' when 'preset:dumbbell-extension' then '哑铃颈后臂屈伸' when 'preset:dumbbell-shoulder-press' then '坐姿哑铃推肩' when 'preset:dumbbell-curl' then '哑铃弯举' when 'preset:dumbbell-incline-curl' then '上斜哑铃弯举' when 'preset:dumbbell-bench-press' then '平板哑铃卧推' when 'preset:dumbbell-incline-press' then '上斜哑铃卧推' when 'preset:dumbbell-row' then '单臂哑铃划船' when 'preset:dumbbell-lateral-raise' then '哑铃侧平举' when 'preset:goblet-squat' then '哑铃高脚杯深蹲' when 'preset:dumbbell-romanian-deadlift' then '哑铃罗马尼亚硬拉' when 'preset:leg-extension' then '坐姿腿屈伸' when 'preset:seated-leg-curl' then '坐姿腿弯举' when 'preset:pec-deck-fly' then '器械夹胸' when 'preset:lower-chest-fly' then '坐姿器械下胸飞鸟' when 'preset:machine-reverse-fly' then '反向飞鸟' when 'preset:barbell-row' then '杠铃俯身划船' when 'preset:barbell-overhead-press' then '杠铃推举' when 'preset:cable-fly' then '飞鸟夹胸' when 'preset:lat-pulldown' then '高位下拉' when 'preset:seated-cable-row' then '坐姿绳索划船' when 'preset:cable-lateral-raise' then '绳索侧平举' when 'preset:triceps-pushdown' then '绳索下压' when 'preset:face-pull' then '绳索面拉' when 'preset:pull-up' then '引体向上' when 'preset:assisted-pull-up' then '辅助引体向上' when 'preset:assisted-dip' then '辅助双杠臂屈伸' when 'preset:hip-adduction' then '坐姿髋内收' when 'preset:hip-abduction' then '坐姿髋外展' when 'preset:smith-squat' then '史密斯深蹲' when 'preset:smith-bench-press' then '史密斯卧推' when 'preset:smith-romanian-deadlift' then '史密斯罗马尼亚硬拉' when 'preset:dead-bug' then '死虫式' when 'preset:plank' then '平板支撑' when 'preset:bird-dog' then '鸟狗式' when 'preset:core-training' then '核心训练' when 'preset:hanging-leg-raise' then '悬垂举腿' when 'preset:hanging-knee-raise' then '悬垂屈膝举腿' when 'preset:hanging-straight' then '悬垂直腿举腿' when 'preset:chin-up' then '反握引体向上' when 'preset:neutral-pull' then '对握引体向上' when 'preset:scapular-pull' then '肩胛引体向上' when 'preset:hang' then '静态悬垂' when 'preset:straight-pulldown' then '绳索直臂下压' when 'preset:one-cable-row' then '单臂绳索划船' when 'preset:one-pulldown' then '单臂高位下拉' when 'preset:low-fly' then '低位绳索夹胸' when 'preset:high-fly' then '高位绳索夹胸' when 'preset:reverse-cable' then '绳索反向飞鸟' when 'preset:front-cable' then '绳索前平举' when 'preset:cable-curl' then '绳索弯举' when 'preset:rope-curl' then '绳索锤式弯举' when 'preset:rope-extension' then '绳索过顶臂屈伸' when 'preset:cable-crunch' then '跪姿绳索卷腹' when 'preset:rope-crunch' then '绳索卷腹' when 'preset:woodchop' then '绳索伐木' when 'preset:pallof' then '帕洛夫抗旋转推' when 'preset:kickback' then '绳索后踢腿' when 'preset:cable-abduction' then '绳索髋外展' when 'preset:smith-incline' then '史密斯上斜卧推' when 'preset:smith-press' then '史密斯推肩' when 'preset:smith-lunge' then '史密斯分腿蹲' when 'preset:smith-calf' then '史密斯提踵' when 'preset:prone-row' then '俯卧哑铃划船' when 'preset:db-reverse' then '哑铃反向飞鸟' when 'preset:wrist' then '哑铃腕弯举' when 'preset:reverse-wrist' then '哑铃反向腕弯举' when 'preset:deadlift' then '杠铃硬拉' when 'preset:push-up' then '俯卧撑' when 'preset:incline-push' then '上斜俯卧撑' when 'preset:squat' then '徒手深蹲' when 'preset:lunge' then '箭步蹲' when 'preset:bridge' then '自重臀桥' when 'preset:single-bridge' then '单腿臀桥' when 'preset:crunch' then '卷腹' when 'preset:reverse-crunch' then '反向卷腹' when 'preset:lying-raise' then '仰卧举腿' when 'preset:side-plank' then '侧平板支撑' when 'preset:farmers-walk' then '农夫行走' when 'preset:suitcase-carry' then '单侧负重行走' when 'preset:barbell-squat' then '杠铃深蹲' when 'preset:barbell-incline-press' then '上斜杠铃卧推' when 'preset:barbell-hip-thrust' then '杠铃臀推' when 'preset:barbell-romanian-deadlift' then '杠铃罗马尼亚硬拉' when 'preset:machine-hip-thrust' then '器械臀桥' when 'preset:hack-squat' then '哈克深蹲' when 'preset:lying-leg-curl' then '俯卧腿弯举' when 'preset:machine-calf-raise' then '器械提踵' when 'preset:machine-shoulder-press' then '器械推肩' when 'preset:dumbbell-fly' then '哑铃飞鸟' when 'preset:dumbbell-bulgarian-split-squat' then '哑铃保加利亚分腿蹲' when 'preset:dips' then '双杠臂屈伸' when 'equipment:eq-09' then '器械举腿' when 'equipment:eq-02' then '器械过顶臂屈伸' when 'equipment:eq-24' then '宽握高位下拉' when 'equipment:eq-25' then 'T 杠划船' when 'equipment:eq-38' then '腰带深蹲' when 'equipment:eq-18' then '臀部深蹲' when 'equipment:eq-33b' then '牧师凳弯举' when 'preset:barbell-decline-press' then '下斜杠铃卧推' when 'preset:back-extension' then '罗马椅挺身' when 'preset:dumbbell-front-raise' then '哑铃前平举' when 'preset:barbell-close-grip-press' then '窄距杠铃卧推' when 'preset:barbell-skull-crusher' then '仰卧杠铃臂屈伸' when 'preset:sit-up' then '仰卧起坐' when 'preset:russian-twist' then '俄罗斯转体' when 'preset:ab-wheel' then '健腹轮' when 'preset:smith-hip-thrust' then '史密斯臀推' when 'preset:sumo-deadlift' then '相扑硬拉' when 'preset:dumbbell-squat' then '哑铃深蹲' when 'preset:seated-calf-raise' then '坐姿提踵' else null end $$;

create or replace function easy_stage2_private.station_supports(station text,movement text) returns boolean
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
 when 'eq-03d' then easy_stage2_private.training_key(movement) in ('preset:cable-abduction','preset:cable-crunch','preset:rope-crunch','preset:cable-curl','preset:cable-fly','preset:cable-lateral-raise','preset:chin-up','preset:face-pull','preset:front-cable','preset:hang','preset:hanging-knee-raise','preset:hanging-leg-raise','preset:hanging-straight','preset:high-fly','preset:kickback','preset:low-fly','preset:neutral-pull','preset:one-cable-row','preset:one-pulldown','preset:pallof','preset:pull-up','preset:reverse-cable','preset:rope-curl','preset:rope-extension','preset:scapular-pull','preset:straight-pulldown','preset:triceps-pushdown','preset:woodchop')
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
 when 'eq-35' then easy_stage2_private.training_key(movement) in ('preset:pec-deck-fly','preset:machine-chest-press')
 when 'eq-34' then easy_stage2_private.training_key(movement) in ('preset:machine-chest-press')
 when 'eq-29' then easy_stage2_private.training_key(movement) in ('preset:bench-press')
 when 'eq-28' then easy_stage2_private.training_key(movement) in ('preset:bench-press')
 when 'eq-36' then easy_stage2_private.training_key(movement) in ('preset:machine-curl')
 when 'eq-31' then easy_stage2_private.training_key(movement) in ('preset:db-reverse','preset:dumbbell-bench-press','preset:dumbbell-curl','preset:dumbbell-extension','preset:dumbbell-incline-press','preset:dumbbell-lateral-raise','preset:dumbbell-romanian-deadlift','preset:dumbbell-row','preset:dumbbell-shoulder-press','preset:farmers-walk','preset:goblet-squat','preset:hammer-curl','preset:prone-row','preset:reverse-wrist','preset:suitcase-carry','preset:wrist','preset:dumbbell-incline-curl')
 when 'eq-33a' then easy_stage2_private.training_key(movement) in ('preset:dumbbell-bench-press','preset:dumbbell-row','preset:incline-push')
 when 'eq-33b' then easy_stage2_private.training_key(movement) in ('equipment:eq-33b')
 when 'eq-33c' then easy_stage2_private.training_key(movement) in ('preset:db-reverse','preset:dumbbell-bench-press','preset:dumbbell-incline-press','preset:dumbbell-row','preset:dumbbell-shoulder-press','preset:prone-row','preset:dumbbell-incline-curl')
 when 'eq-32' then easy_stage2_private.training_key(movement) in ('preset:barbell-curl','preset:barbell-overhead-press','preset:barbell-row','preset:deadlift')
 when 'eq-30b' then easy_stage2_private.training_key(movement) in ('preset:smith-bench-press','preset:smith-calf','preset:smith-incline','preset:smith-lunge','preset:smith-press','preset:smith-romanian-deadlift','preset:smith-squat')
 when 'eq-30a' then easy_stage2_private.training_key(movement) in ('preset:smith-bench-press','preset:smith-calf','preset:smith-incline','preset:smith-lunge','preset:smith-press','preset:smith-romanian-deadlift','preset:smith-squat')
 else false end $$;

create or replace function easy_stage2_private.checked_load_context(p jsonb) returns text
language sql immutable security invoker set search_path='' as $$
 select case when coalesce(p->>'equipmentId','')<>'' then null
 when p->>'loadContext'='standard-free-weight' and
 ((p->>'movementId'=any(array['preset:bench-press','preset:barbell-curl','preset:barbell-row','preset:barbell-overhead-press','preset:deadlift','preset:barbell-squat','preset:barbell-incline-press','preset:barbell-hip-thrust','preset:barbell-romanian-deadlift','preset:barbell-decline-press','preset:barbell-close-grip-press','preset:barbell-skull-crusher','preset:sumo-deadlift']) and p->>'mode' in ('total','plates','bar'))
 or (p->>'movementId'=any(array['preset:hammer-curl','preset:dumbbell-extension','preset:dumbbell-shoulder-press','preset:dumbbell-curl','preset:dumbbell-incline-curl','preset:dumbbell-bench-press','preset:dumbbell-incline-press','preset:dumbbell-row','preset:dumbbell-lateral-raise','preset:goblet-squat','preset:dumbbell-romanian-deadlift','preset:prone-row','preset:db-reverse','preset:wrist','preset:reverse-wrist','preset:farmers-walk','preset:suitcase-carry','preset:dumbbell-fly','preset:dumbbell-bulgarian-split-squat','preset:dumbbell-front-raise','preset:dumbbell-squat']) and p->>'mode'='dumbbell')) then 'standard-free-weight'
 when jsonb_typeof(p->'loadContext')='string' and p->>'loadContext' like 'machine:%'
 and char_length(substr(p->>'loadContext',9)) between 1 and 40
 and btrim(substr(p->>'loadContext',9))=substr(p->>'loadContext',9)
 and (p->>'loadContext') !~ '[[:cntrl:]]' and p->>'mode'<>'body' then p->>'loadContext'
 else null end
$$;
commit;
