-- Phase 1 candidate only. Additive private storage; no change to training, health
-- imports, backup or partner tables. Apply only after separate release approval.
begin;
do $$ begin
 if pg_catalog.to_regprocedure('easy_private.lite_backup_lock_owner(uuid)') is null
 then raise exception 'Verified account contract required'; end if;
end $$;
create table easy_private.lite_nutrition_heads(
 owner_id uuid primary key references easy_private.accounts(user_id),
 profile_id text not null, revision bigint not null default 0 check(revision>=0),
 unique(owner_id,profile_id)
);
create table easy_private.lite_nutrition_logs(
 owner_id uuid not null, profile_id text not null, logical_date date not null,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
 field_revisions jsonb not null default '{}' check(jsonb_typeof(field_revisions)='object'),
 revision bigint not null check(revision>0),
 client_updated_at bigint not null check(client_updated_at>=0),
 updated_at timestamptz not null default pg_catalog.clock_timestamp(),
 deleted_at timestamptz,
 primary key(owner_id,profile_id,logical_date),unique(owner_id,revision),
 foreign key(owner_id,profile_id) references easy_private.lite_nutrition_heads(owner_id,profile_id)
);
create table easy_private.lite_nutrition_receipts(
 owner_id uuid not null references easy_private.lite_nutrition_heads(owner_id),
 operation_id uuid not null,request_digest bytea not null check(octet_length(request_digest)=32),
 revision bigint not null check(revision>=0),created_at timestamptz not null default pg_catalog.clock_timestamp(),
 primary key(owner_id,operation_id)
);
alter table easy_private.lite_nutrition_heads enable row level security;
alter table easy_private.lite_nutrition_logs enable row level security;
alter table easy_private.lite_nutrition_receipts enable row level security;
revoke all on easy_private.lite_nutrition_heads,easy_private.lite_nutrition_logs,easy_private.lite_nutrition_receipts from public,anon,authenticated,service_role;
-- Restrictive owner predicate, plus no permissive policy and no table grants:
-- even future permissive authenticated policies must meet auth.uid() = owner_id.
create policy nutrition_heads_owner on easy_private.lite_nutrition_heads as restrictive for all to authenticated
 using ((select auth.uid())=owner_id) with check ((select auth.uid())=owner_id);
create policy nutrition_logs_owner on easy_private.lite_nutrition_logs as restrictive for all to authenticated
 using ((select auth.uid())=owner_id) with check ((select auth.uid())=owner_id);
create policy nutrition_receipts_owner on easy_private.lite_nutrition_receipts as restrictive for all to authenticated
 using ((select auth.uid())=owner_id) with check ((select auth.uid())=owner_id);

create function easy_private.nutrition_validate_op(p jsonb) returns void
language plpgsql immutable security invoker set search_path='' as $$
declare k text;v jsonb;d date;delta bigint;ek text;ev jsonb;lim integer;
begin
 if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>8192
 or not(p ?& array['id','date','patch','waterDelta','updatedAt'])
 or exists(select 1 from jsonb_object_keys(p) x where x not in('id','date','patch','waterDelta','updatedAt','onlyIfMissing'))
 or jsonb_typeof(p->'id') is distinct from 'string'
 or (p->>'id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
 or jsonb_typeof(p->'date') is distinct from 'string' or (p->>'date') !~ '^\d{4}-\d{2}-\d{2}$'
 or jsonb_typeof(p->'patch') is distinct from 'object'
 or jsonb_typeof(p->'waterDelta') is distinct from 'number' or (p->>'waterDelta') !~ '^-?\d+$'
 or jsonb_typeof(p->'updatedAt') is distinct from 'number' or (p->>'updatedAt') !~ '^\d+$'
 or (p ? 'onlyIfMissing' and p->'onlyIfMissing' is distinct from 'true'::jsonb)
 then raise exception 'INVALID_NUTRITION_OPERATION' using errcode='22023';end if;
 d:=(p->>'date')::date;delta:=(p->>'waterDelta')::bigint;
 if to_char(d,'YYYY-MM-DD')<>p->>'date' or abs(delta)>1000000 or delta%500<>0
 or (p->>'updatedAt')::numeric>9007199254740991
 or (p->'patch'='{}'::jsonb and delta=0 and not(p ? 'onlyIfMissing'))
 then raise exception 'INVALID_NUTRITION_OPERATION' using errcode='22023';end if;
 for k,v in select key,value from jsonb_each(p->'patch') loop
  if k in('dayTypeManualOverride','meals.snackDone','meals.preWorkoutBanana','meals.extraGreens','meals.usedIodizedSalt','supplements.probiotic','supplements.fishOilAndD3','supplements.creatine','supplements.magnesium','thawedNextMeat') and jsonb_typeof(v)='boolean' then continue;end if;
  if k='dayType' and v in('"training"'::jsonb,'"rest"'::jsonb) then continue;end if;
  if k='meals.breakfast' and v in('"standard"'::jsonb,'"light_carb"'::jsonb,'"skipped"'::jsonb,'null'::jsonb) then continue;end if;
  if k='meals.lunch' and v in('"balanced"'::jsonb,'"high_carb_low_protein"'::jsonb,'"heavy_oil_sodium"'::jsonb,'null'::jsonb) then continue;end if;
  if k='meals.dinner' and v in('"chicken"'::jsonb,'"beef"'::jsonb,'"shrimp"'::jsonb,'"fish_tofu"'::jsonb,'"eat_out"'::jsonb,'null'::jsonb) then continue;end if;
  if k='supplements.wheyScoops' and v in('0'::jsonb,'1'::jsonb,'2'::jsonb) then continue;end if;
  if k='estimate' then
   if v='null'::jsonb then continue;end if;
   if jsonb_typeof(v) is distinct from 'object' or not(v ?& array['mealKey','wheyScoops','foodProteinG','wheyProteinG','calciumMg','sodiumMg'])
    or exists(select 1 from jsonb_object_keys(v) x where x not in('mealKey','wheyScoops','foodProteinG','wheyProteinG','calciumMg','sodiumMg'))
    or jsonb_typeof(v->'mealKey') is distinct from 'string' or char_length(v->>'mealKey')>250
    or (v->>'mealKey') !~ '^[a-z0-9_|-]+$'
    or v->'wheyScoops' not in('0'::jsonb,'1'::jsonb,'2'::jsonb)
   then raise exception 'INVALID_NUTRITION_ESTIMATE' using errcode='22023';end if;
   for ek,ev in select key,value from jsonb_each(v) where key in('foodProteinG','wheyProteinG','calciumMg','sodiumMg') loop
    if ev='null'::jsonb then continue;end if;
    lim:=case ek when 'foodProteinG' then 1000 when 'wheyProteinG' then 100 when 'calciumMg' then 20000 else 50000 end;
    if jsonb_typeof(ev) is distinct from 'number' or (ev#>>'{}') !~ '^\d+$' or (ev#>>'{}')::numeric>lim
     or (ek='wheyProteinG' and ev='0'::jsonb) then raise exception 'INVALID_NUTRITION_ESTIMATE' using errcode='22023';end if;
   end loop;
   continue;
  end if;
  if k='note' and jsonb_typeof(v)='string' and char_length(v#>>'{}')<=300 then continue;end if;
  raise exception 'INVALID_NUTRITION_FIELD' using errcode='22023';
 end loop;
 if p->'patch'->'dayTypeManualOverride'='true'::jsonb and not(p->'patch' ? 'dayType')
 then raise exception 'INVALID_NUTRITION_DAY_TYPE' using errcode='22023';end if;
end $$;
revoke all on function easy_private.nutrition_validate_op(jsonb) from public,anon,authenticated,service_role;

-- Serialize each owner's updates via the established nonanonymous, current
-- session, server profile mapping + account lock. Never accept caller owner IDs.
create function public.easy_lite_nutrition_push(p_operation jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();profile text;d date;oid uuid;digest bytea;receipt easy_private.lite_nutrition_receipts%rowtype;
 head easy_private.lite_nutrition_heads%rowtype;rowval easy_private.lite_nutrition_logs%rowtype;exists_row boolean;
 payload jsonb;fr jsonb;rev bigint;delta bigint;k text;client_ms bigint;
begin
 profile:=easy_private.lite_backup_lock_owner(uid);
 perform easy_private.nutrition_validate_op(p_operation);
 d:=(p_operation->>'date')::date;oid:=(p_operation->>'id')::uuid;
 digest:=pg_catalog.sha256(pg_catalog.convert_to(p_operation::text,'UTF8'));
 client_ms:=(p_operation->>'updatedAt')::bigint;
 insert into easy_private.lite_nutrition_heads(owner_id,profile_id) values(uid,profile) on conflict(owner_id) do nothing;
 select * into head from easy_private.lite_nutrition_heads where owner_id=uid;
 if head.profile_id is distinct from profile then raise exception 'NUTRITION_PROFILE_CHANGED' using errcode='42501';end if;
 select * into rowval from easy_private.lite_nutrition_logs where owner_id=uid and profile_id=profile and logical_date=d;exists_row:=found;
 select * into receipt from easy_private.lite_nutrition_receipts where owner_id=uid and operation_id=oid;
 if found then
  if receipt.request_digest<>digest or not exists_row then raise exception 'NUTRITION_OPERATION_MISMATCH' using errcode='22023';end if;
 elsif exists_row and (p_operation->'onlyIfMissing'='true'::jsonb or rowval.deleted_at is not null) then
  -- Backup import never overwrites an existing/tombstoned cloud day.
  insert into easy_private.lite_nutrition_receipts values(uid,oid,digest,rowval.revision,pg_catalog.clock_timestamp());
 else
  rev:=head.revision+1;payload:=coalesce(rowval.payload,'{}'::jsonb)||(p_operation->'patch');
  fr:=coalesce(rowval.field_revisions,'{}'::jsonb);
  for k in select jsonb_object_keys(p_operation->'patch') loop fr:=jsonb_set(fr,array[k],to_jsonb(rev::text));end loop;
  delta:=(p_operation->>'waterDelta')::bigint;
  if delta<>0 then
   payload:=jsonb_set(payload,array['waterMl'],to_jsonb(greatest(0,least(1000000,coalesce((rowval.payload->>'waterMl')::bigint,0)+delta))));
   fr:=jsonb_set(fr,array['waterMl'],to_jsonb(rev::text));
  end if;
  insert into easy_private.lite_nutrition_logs(owner_id,profile_id,logical_date,payload,field_revisions,revision,client_updated_at)
  values(uid,profile,d,payload,fr,rev,client_ms)
  on conflict(owner_id,profile_id,logical_date) do update set payload=excluded.payload,field_revisions=excluded.field_revisions,revision=excluded.revision,client_updated_at=excluded.client_updated_at,updated_at=pg_catalog.clock_timestamp()
  returning * into rowval;
  update easy_private.lite_nutrition_heads set revision=rev where owner_id=uid;
  insert into easy_private.lite_nutrition_receipts values(uid,oid,digest,rev,pg_catalog.clock_timestamp());
 end if;
 return jsonb_build_object('owner_id',uid,'profile_id',profile,'operation_id',oid,
 'row',jsonb_build_object('date',to_char(rowval.logical_date,'YYYY-MM-DD'),'fields',rowval.payload,'revision',rowval.revision::text,'updatedAt',floor(extract(epoch from rowval.updated_at)*1000)::bigint));
end $$;

create function public.easy_lite_nutrition_pull(p_after text default '0') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();profile text;head easy_private.lite_nutrition_heads%rowtype;
 after_rev bigint;head_rev bigint:=0;last_rev bigint;count_rows integer;rows jsonb;more boolean;
begin
 profile:=easy_private.lite_backup_lock_owner(uid);
 if p_after is null or p_after !~ '^(0|[1-9]\d{0,18})$' then raise exception 'INVALID_NUTRITION_CURSOR' using errcode='22023';end if;
 after_rev:=p_after::bigint;
 select * into head from easy_private.lite_nutrition_heads where owner_id=uid;
 if found then
  if head.profile_id is distinct from profile then raise exception 'NUTRITION_PROFILE_CHANGED' using errcode='42501';end if;
  head_rev:=head.revision;
 end if;
 if after_rev>head_rev then raise exception 'INVALID_NUTRITION_CURSOR' using errcode='22023';end if;
 select coalesce(jsonb_agg(jsonb_build_object('date',to_char(r.logical_date,'YYYY-MM-DD'),'fields',r.payload,'revision',r.revision::text,'updatedAt',floor(extract(epoch from r.updated_at)*1000)::bigint) order by r.revision),'[]'::jsonb),
 count(*)::integer,max(r.revision) into rows,count_rows,last_rev
 from (select * from easy_private.lite_nutrition_logs where owner_id=uid and profile_id=profile and revision>after_rev order by revision limit 100) r;
 more:=count_rows=100 and last_rev<head_rev;
 return jsonb_build_object('owner_id',uid,'profile_id',profile,'rows',rows,'next',(case when more then last_rev else head_rev end)::text,'more',more);
end $$;
revoke all on function public.easy_lite_nutrition_push(jsonb),public.easy_lite_nutrition_pull(text) from public,anon,authenticated,service_role;
grant execute on function public.easy_lite_nutrition_push(jsonb),public.easy_lite_nutrition_pull(text) to authenticated;
commit;
