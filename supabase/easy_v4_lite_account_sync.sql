-- Additive isolated candidate: bounded per-record CAS, caller-bound ownership,
-- immutable operation receipts. No legacy room, buddy relationship or V3 backup
-- is modified; an existing V3 backup blocks V4 first-use until reviewed.
begin;
do $$ begin
 if pg_catalog.to_regprocedure('easy_private.lite_backup_lock_owner(uuid)') is null
  or pg_catalog.to_regprocedure('easy_private.lite_backup_validate(jsonb,uuid,text)') is null
  or pg_catalog.to_regclass('easy_private.lite_backup_snapshots') is null then
  raise exception 'V3 verified account contract required';
 end if;
end $$;
create table easy_private.lite_sync_heads(
 owner_id uuid primary key references easy_private.accounts(user_id),
 profile_id text not null,
 revision bigint not null check(revision>0)
);
create table easy_private.lite_sync_rows(
 owner_id uuid not null references easy_private.lite_sync_heads(owner_id),
 kind text not null check(kind in('profile','movement','set','activity','sport','body','scheme','correction')),
 item_id text not null,
 revision bigint not null check(revision>0),
 deleted boolean not null,
 value jsonb not null,
 -- Retain last live bytes on deletion, scoped to owner. An ordinary stale edit
 -- may never restore the deleted row. Explicit restore requires current CAS.
 last_live_value jsonb,
 updated_at timestamptz not null default pg_catalog.clock_timestamp(),
 primary key(owner_id,kind,item_id), unique(owner_id,revision)
);
create table easy_private.lite_sync_receipts(
 owner_id uuid not null references easy_private.lite_sync_heads(owner_id),
 operation_id uuid not null,
 profile_id text not null,
 request_digest bytea not null check(pg_catalog.octet_length(request_digest)=32),
 status text not null check(status in('applied','conflict')),
 first_revision bigint,
 created_at timestamptz not null default pg_catalog.clock_timestamp(),
 primary key(owner_id,operation_id),
 check((status='applied')=(first_revision is not null))
);
alter table easy_private.lite_sync_heads enable row level security;
alter table easy_private.lite_sync_rows enable row level security;
alter table easy_private.lite_sync_receipts enable row level security;
revoke all on easy_private.lite_sync_heads,easy_private.lite_sync_rows,easy_private.lite_sync_receipts from public,anon,authenticated,service_role;

-- Reuse the exact V3 recursive owner/credential/date/schema validator on
-- each row independently. Never authorize on nickname or a client owner ID.
create function easy_private.lite_sync_validate_change(c jsonb,uid uuid,profile text) returns void
language plpgsql immutable security invoker set search_path='' as $$
declare kind text; id text; value jsonb; deleted boolean; doc jsonb; field text;
begin
 if pg_catalog.jsonb_typeof(c) is distinct from 'object'
   or not(c ?& array['kind','id','expected','deleted','value'])
   or exists(select 1 from pg_catalog.jsonb_object_keys(c) as k(k) where k.k not in('kind','id','expected','deleted','value'))
   or pg_catalog.jsonb_typeof(c->'kind') is distinct from 'string'
   or pg_catalog.jsonb_typeof(c->'id') is distinct from 'string'
   or pg_catalog.jsonb_typeof(c->'expected') is distinct from 'string'
   or (c->>'expected') !~ '^(0|[1-9][0-9]{0,18})$'
   or pg_catalog.jsonb_typeof(c->'value') is distinct from 'object'
   or pg_catalog.jsonb_typeof(c->'deleted') is distinct from 'boolean' then
  raise exception 'INVALID_SYNC_CHANGE' using errcode='22023';
 end if;
 -- bigint cast also rejects out-of-range decimal strings.
 perform (c->>'expected')::bigint;
 kind:=c->>'kind';id:=c->>'id';value:=c->'value';deleted:=(c->>'deleted')::boolean;
 if id='' or pg_catalog.btrim(id)<>id or pg_catalog.char_length(id)>1024 or id ~ '[[:cntrl:]]' or id in('__proto__','constructor','prototype') then
  raise exception 'INVALID_SYNC_ID' using errcode='22023';
 end if;
 field:=case kind when 'profile' then 'profiles' when 'movement' then 'movements' when 'set' then 'sets'
  when 'activity' then 'activities' when 'sport' then 'sports' when 'body' then 'bodyStats'
  when 'scheme' then 'plans' when 'correction' then 'correctionBackups' else null end;
 if field is null then raise exception 'INVALID_SYNC_KIND' using errcode='22023';end if;
 doc:=pg_catalog.jsonb_build_object('_schemaVersion',1,'profiles',pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('id',profile,'name','')),
  'movements','[]'::jsonb,'sets','[]'::jsonb,'activities','[]'::jsonb,'sports','[]'::jsonb,'bodyStats','[]'::jsonb,'plans','[]'::jsonb,'correctionBackups','[]'::jsonb,'_tombstones','{}'::jsonb);
 if deleted then
  if kind not in('movement','set','sport','body','scheme') or value->>'kind' is distinct from kind or value->'deleted' is distinct from 'true'::jsonb
   or exists(select 1 from pg_catalog.jsonb_object_keys(value) as k(k) where k.k not in('kind','deleted','updatedAt')) then
   raise exception 'INVALID_SYNC_DELETE' using errcode='22023';
  end if;
  doc:=pg_catalog.jsonb_set(doc,array['_tombstones'],pg_catalog.jsonb_build_object(id,value));
 else
  if kind='correction' then
   if id !~ '^sha:[0-9a-f]{64}:[1-9][0-9]*$' then raise exception 'INVALID_SYNC_CORRECTION' using errcode='22023';end if;
  elsif pg_catalog.jsonb_typeof(value->'id') is distinct from 'string' or value->>'id' is distinct from id then
   raise exception 'INVALID_SYNC_ID' using errcode='22023';
  end if;
  doc:=pg_catalog.jsonb_set(doc,array[field],pg_catalog.jsonb_build_array(value));
 end if;
 perform easy_private.lite_backup_validate(doc,uid,profile);
end $$;
revoke all on function easy_private.lite_sync_validate_change(jsonb,uuid,text) from public,anon,authenticated,service_role;

create function public.easy_v4_lite_sync_pull(p_after text,p_head text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); profile text; h easy_private.lite_sync_heads%rowtype;
 after_rev bigint; head_rev bigint:=0; next_rev bigint; page jsonb; last_rev bigint; legacy boolean:=false;
begin
 profile:=easy_private.lite_backup_lock_owner(uid);
 if p_after is null or p_after !~ '^(0|[1-9][0-9]{0,18})$' or (p_head is not null and p_head !~ '^(0|[1-9][0-9]{0,18})$') then
  raise exception 'INVALID_SYNC_CURSOR' using errcode='22023';
 end if;
 after_rev:=p_after::bigint;
 select * into h from easy_private.lite_sync_heads where owner_id=uid;
 if found then
  if h.profile_id is distinct from profile then raise exception 'SYNC_PROFILE_CHANGED' using errcode='42501';end if;
  head_rev:=h.revision;
  if not exists(select 1 from easy_private.lite_sync_rows r where r.owner_id=uid and r.kind='profile' and r.item_id=profile and not r.deleted) then
   raise exception 'SYNC_PROFILE_MISSING' using errcode='22023';
  end if;
 else
  legacy:=exists(select 1 from easy_private.lite_backup_snapshots s where s.owner_id=uid);
 end if;
 if p_head is not null and p_head::bigint<>head_rev then raise exception 'SYNC_HEAD_CHANGED' using errcode='40001';end if;
 if after_rev>head_rev then raise exception 'INVALID_SYNC_CURSOR' using errcode='22023';end if;
 -- Pages are fenced to a single head. Latest rows may have skipped revision
 -- numbers, but the cursor advances only to the final row or proven head.
 with candidates as (
  select r.kind,r.item_id,r.revision,r.deleted,r.value,
   pg_catalog.row_number() over(order by r.revision) rn,
   pg_catalog.sum(pg_catalog.octet_length(r.value::text)+pg_catalog.octet_length(r.item_id)+128) over(order by r.revision) sz
  from easy_private.lite_sync_rows r where r.owner_id=uid and r.revision>after_rev
  order by r.revision limit 100
 ), chosen as (select * from candidates where rn=1 or sz<=524288)
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind',kind,'id',item_id,'revision',revision::text,'deleted',deleted,'value',value) order by revision),'[]'::jsonb),max(revision)
 into page,last_rev from chosen;
 next_rev:=case when last_rev is null or not exists(select 1 from easy_private.lite_sync_rows r where r.owner_id=uid and r.revision>last_rev) then head_rev else last_rev end;
 return pg_catalog.jsonb_build_object('owner_id',uid,'profile_id',profile,'revision',head_rev::text,'next',next_rev::text,'rows',page,'legacy_backup',legacy);
end $$;

create function public.easy_v4_lite_sync_push(p_operation_id uuid,p_changes jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();profile text;h easy_private.lite_sync_heads%rowtype;r easy_private.lite_sync_rows%rowtype;
 receipt easy_private.lite_sync_receipts%rowtype;c jsonb;v_kind text;v_id text;v jsonb;deleted boolean;expected bigint;actual bigint;
 head_rev bigint:=0;first_rev bigint;n integer;request_digest bytea;conflict boolean:=false;status text;result_rows jsonb;
begin
 profile:=easy_private.lite_backup_lock_owner(uid);
 if p_operation_id is null or pg_catalog.jsonb_typeof(p_changes) is distinct from 'array' or pg_catalog.octet_length(p_changes::text)>524288 then
  raise exception 'INVALID_SYNC_BATCH' using errcode='22023';
 end if;
 n:=pg_catalog.jsonb_array_length(p_changes);if n<1 or n>100 then raise exception 'INVALID_SYNC_BATCH' using errcode='22023';end if;
 request_digest:=pg_catalog.sha256(pg_catalog.convert_to(p_changes::text,'UTF8'));
 select * into h from easy_private.lite_sync_heads where owner_id=uid;
 if found then
  if h.profile_id is distinct from profile then raise exception 'SYNC_PROFILE_CHANGED' using errcode='42501';end if;head_rev:=h.revision;
 elsif exists(select 1 from easy_private.lite_backup_snapshots s where s.owner_id=uid) then
  raise exception 'SYNC_LEGACY_BACKUP_EXISTS' using errcode='22023';
 end if;
 for c in select value from pg_catalog.jsonb_array_elements(p_changes) loop
  perform easy_private.lite_sync_validate_change(c,uid,profile);
 end loop;
 if (select pg_catalog.count(distinct (x.value->>'kind',x.value->>'id')) from pg_catalog.jsonb_array_elements(p_changes) x)<>n then
  raise exception 'SYNC_DUPLICATE_ROWS' using errcode='22023';
 end if;
 if exists(select 1 from pg_catalog.jsonb_array_elements(p_changes) x where (x.value->>'deleted')::boolean
  group by x.value->>'id' having pg_catalog.count(*)>1) then raise exception 'SYNC_DELETE_COLLISION' using errcode='22023';end if;
 select * into receipt from easy_private.lite_sync_receipts where owner_id=uid and operation_id=p_operation_id;
 if found then
  if receipt.profile_id is distinct from profile or receipt.request_digest<>request_digest then raise exception 'SYNC_OPERATION_ID_CONFLICT' using errcode='22023';end if;
  status:=case when receipt.status='applied' then 'already' else 'conflict' end;first_rev:=receipt.first_revision;
 else
  -- First account use is a single atomic cloud initialization: only a verified
  -- generic profile and its canonical blank plan, never client defaults from
  -- another account. Concurrent initializer loses its expected=0 CAS.
  if head_rev=0 then
   if n<>2 or not exists(select 1 from pg_catalog.jsonb_array_elements(p_changes) x where x.value->>'kind'='profile' and x.value->>'id'=profile
       and x.value->>'expected'='0' and x.value->'deleted'='false'::jsonb and x.value->'value'->>'gymMode'='generic')
     or not exists(select 1 from pg_catalog.jsonb_array_elements(p_changes) x where x.value->>'kind'='scheme' and x.value->>'id'='scheme:default:'||profile
       and x.value->>'expected'='0' and x.value->'deleted'='false'::jsonb and x.value->'value'->>'source'='blank'
       and x.value->'value'->>'entryType'='planScheme' and x.value->'value'->'active'='true'::jsonb) then
    raise exception 'SYNC_INITIAL_PROFILE_REQUIRED' using errcode='22023';
   end if;
  end if;
  for c in select value from pg_catalog.jsonb_array_elements(p_changes) loop
   v_kind:=c->>'kind';v_id:=c->>'id';expected:=(c->>'expected')::bigint;
   select * into r from easy_private.lite_sync_rows s where s.owner_id=uid and s.kind=v_kind and s.item_id=v_id;
   actual:=case when found then r.revision else 0 end;
   if actual<>expected then conflict:=true;end if;
   if (c->>'deleted')::boolean and actual=0 and expected=0 then raise exception 'SYNC_UNKNOWN_DELETE' using errcode='22023';end if;
   if v_kind='correction' and actual<>0 and actual=expected and r.value is distinct from c->'value' then raise exception 'SYNC_CORRECTION_IMMUTABLE' using errcode='22023';end if;
   if (c->>'deleted')::boolean and exists(select 1 from easy_private.lite_sync_rows s where s.owner_id=uid and s.item_id=v_id and s.kind<>v_kind and s.deleted) then
    raise exception 'SYNC_DELETE_COLLISION' using errcode='22023';
   end if;
  end loop;
  if conflict then
   status:='conflict';first_rev:=null;
  else
   first_rev:=head_rev+1;status:='applied';
   if head_rev=0 then insert into easy_private.lite_sync_heads(owner_id,profile_id,revision) values(uid,profile,n);end if;
   for c in select value from pg_catalog.jsonb_array_elements(p_changes) loop
    v_kind:=c->>'kind';v_id:=c->>'id';v:=c->'value';deleted:=(c->>'deleted')::boolean;
    head_rev:=head_rev+1;
    insert into easy_private.lite_sync_rows as s(owner_id,kind,item_id,revision,deleted,value,last_live_value)
    values(uid,v_kind,v_id,head_rev,deleted,v,null)
    on conflict(owner_id,kind,item_id) do update set revision=excluded.revision,deleted=excluded.deleted,value=excluded.value,
      last_live_value=case when excluded.deleted then case when s.deleted then s.last_live_value else s.value end else null end,
      updated_at=pg_catalog.clock_timestamp();
   end loop;
   update easy_private.lite_sync_heads set revision=head_rev where owner_id=uid;
  end if;
  -- Valid first initialization cannot conflict with absent head. Existing
  -- head stores conflict receipts immutably; a later retry never mutates.
  insert into easy_private.lite_sync_receipts(owner_id,operation_id,profile_id,request_digest,status,first_revision)
   values(uid,p_operation_id,profile,request_digest,status,first_rev);
 end if;
 if status='conflict' then result_rows:='[]'::jsonb;
 else
  -- Reconstruct historic ACK from the exact replay payload and assigned range;
  -- never return newer server content as ACK of older local bytes.
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind',x.value->>'kind','id',x.value->>'id',
   'revision',(first_rev+x.ordinality-1)::text,'deleted',x.value->'deleted','value',x.value->'value') order by x.ordinality)
  into result_rows from pg_catalog.jsonb_array_elements(p_changes) with ordinality x(value,ordinality);
 end if;
 return pg_catalog.jsonb_build_object('owner_id',uid,'profile_id',profile,'operation_id',p_operation_id,'status',status,'rows',result_rows);
end $$;

-- Owner-only recovery view of last live bytes. No implicit restore; client
-- must explicitly put the row at the tombstone's current CAS revision.
create function public.easy_v4_lite_sync_recoverable(p_after text default '0') returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); profile text; h easy_private.lite_sync_heads%rowtype; rows jsonb;
begin
 profile:=easy_private.lite_backup_lock_owner(uid);
 if p_after is null or p_after !~ '^(0|[1-9][0-9]{0,18})$' then raise exception 'INVALID_SYNC_CURSOR' using errcode='22023';end if;
 select * into h from easy_private.lite_sync_heads where owner_id=uid;
 if found and h.profile_id is distinct from profile then raise exception 'SYNC_PROFILE_CHANGED' using errcode='42501';end if;
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind',r.kind,'id',r.item_id,'revision',r.revision::text,'value',r.last_live_value,'deleted_at',r.updated_at) order by r.revision),'[]'::jsonb)
 into rows from (select * from easy_private.lite_sync_rows s where s.owner_id=uid and s.deleted and s.last_live_value is not null and s.revision>p_after::bigint order by s.revision limit 50) r;
 return pg_catalog.jsonb_build_object('owner_id',uid,'profile_id',profile,'rows',rows);
end $$;
revoke all on function public.easy_v4_lite_sync_pull(text,text) from public,anon,authenticated,service_role;
revoke all on function public.easy_v4_lite_sync_push(uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.easy_v4_lite_sync_recoverable(text) from public,anon,authenticated,service_role;
grant execute on function public.easy_v4_lite_sync_pull(text,text) to authenticated;
grant execute on function public.easy_v4_lite_sync_push(uuid,jsonb) to authenticated;
grant execute on function public.easy_v4_lite_sync_recoverable(text) to authenticated;
commit;
