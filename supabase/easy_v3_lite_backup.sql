-- Candidate only: private whole-document Lite backup, not live per-record sync.
-- Additive; no legacy room/account/partner mutations, no service role API.
-- Apply only after exact isolated Auth/REST/RLS and existing schema verification.
begin;
do $$
begin
  if pg_catalog.to_regclass('easy_private.accounts') is null
    or pg_catalog.to_regprocedure('easy_private.caller_ready()') is null
    or pg_catalog.to_regprocedure('auth.uid()') is null
    or pg_catalog.to_regprocedure('auth.jwt()') is null
    or not exists(select 1 from information_schema.columns
      where table_schema='easy_private' and table_name='accounts' and column_name='user_id' and data_type='uuid')
    or not exists(select 1 from information_schema.columns
      where table_schema='easy_private' and table_name='accounts' and column_name='legacy_profile_id' and data_type='text')
    or not exists(select 1 from information_schema.columns
      where table_schema='auth' and table_name='users' and column_name='is_anonymous' and data_type='boolean') then
    raise exception 'Existing verified V2 account + nonanonymous Auth contract required';
  end if;
end $$;

-- Only these two RPCs are exposed to authenticated callers. No direct table
-- access or RLS policy for any Data API role, even users who are partners.
create table easy_private.lite_backup_snapshots (
  owner_id uuid primary key references easy_private.accounts(user_id),
  profile_id text not null,
  revision bigint not null check(revision>0),
  document jsonb not null,
  updated_at timestamptz not null default pg_catalog.clock_timestamp()
);
alter table easy_private.lite_backup_snapshots enable row level security;
revoke all on easy_private.lite_backup_snapshots from public,anon,authenticated,service_role;

-- Digests, not a second copy of the training history, are kept as immutable
-- operation receipts. Successful replay returns the original committed revision;
-- conflict replay never unexpectedly turns into a write, even for a future rev.
create table easy_private.lite_backup_receipts (
  owner_id uuid not null references easy_private.accounts(user_id),
  operation_id uuid not null,
  profile_id text not null,
  expected_revision bigint not null check(expected_revision>=0),
  document_digest bytea not null check(pg_catalog.octet_length(document_digest)=32),
  outcome text not null check(outcome in('applied','conflict')),
  result_revision bigint not null check(result_revision>=0),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key(owner_id,operation_id)
);
create index lite_backup_receipts_owner_time on easy_private.lite_backup_receipts(owner_id,created_at);
alter table easy_private.lite_backup_receipts enable row level security;
revoke all on easy_private.lite_backup_receipts from public,anon,authenticated,service_role;

-- Lock the existing account row, serializing the first write as well as later
-- CAS operations. Check current session, nonanonymous user and mapping again
-- after the lock: deactivation or mapping changes cannot silently rebind data.
create function easy_private.lite_backup_lock_owner(p_uid uuid) returns text
language plpgsql security invoker set search_path='' as $$
declare v_profile text;
begin
  if p_uid is null or p_uid is distinct from auth.uid()
    or not coalesce(easy_private.caller_ready(),false)
    or (auth.jwt() ? 'is_anonymous' and auth.jwt()->'is_anonymous' is distinct from 'false'::jsonb) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  select coalesce(a.legacy_profile_id,a.user_id::text) into v_profile
    from easy_private.accounts a where a.user_id=p_uid for update;
  if not found or not coalesce(easy_private.caller_ready(),false)
    or not exists(select 1 from auth.users u where u.id=p_uid and u.is_anonymous is false)
    or v_profile is null or pg_catalog.btrim(v_profile)<>v_profile
    or v_profile='' or pg_catalog.char_length(v_profile)>250
    or v_profile ~ '[[:cntrl:]]' then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  return v_profile;
end $$;
revoke all on function easy_private.lite_backup_lock_owner(uuid) from public,anon,authenticated,service_role;

-- Whole Schema-1 document: preserve original array order, IDs, null/zero,
-- opaque legacy fields, dates, correction evidence, tombstones, and local
-- metadata exactly as JSON values. Reject foreign ownership or credentials
-- without rewriting anything; opaque historic rows may remain local/exported
-- for manual review when they do not meet this private account scope.
create function easy_private.lite_backup_validate(p_document jsonb,p_uid uuid,p_profile text) returns void
language plpgsql immutable security invoker set search_path='' as $$
declare v_field text; v_row jsonb; v_day text; v_key text;
  v_arrays constant text[] := array['profiles','movements','sets','activities','sports','bodyStats','plans','correctionBackups'];
  v_fields constant text[] := array['_schemaVersion','profiles','movements','sets','activities','sports','bodyStats','plans','correctionBackups','_tombstones','_syncPending','_syncVersions'];
  v_kinds constant text[] := array['profile','movement','set','sport','body','scheme'];
begin
  if p_document is null or pg_catalog.jsonb_typeof(p_document) is distinct from 'object'
    or pg_catalog.octet_length(p_document::text)>2097152
    or p_document->'_schemaVersion' is distinct from '1'::jsonb
    or not(p_document ?& (v_arrays || array['_schemaVersion','_tombstones']))
    or exists(select 1 from pg_catalog.jsonb_object_keys(p_document) as f(key)
      where not(f.key=any(v_fields))) then
    raise exception 'INVALID_BACKUP_DOCUMENT' using errcode='22023';
  end if;
  foreach v_field in array v_arrays loop
    if pg_catalog.jsonb_typeof(p_document->v_field) is distinct from 'array'
      or exists(select 1 from pg_catalog.jsonb_array_elements(p_document->v_field) as r(row)
        where pg_catalog.jsonb_typeof(r.row) is distinct from 'object') then
      raise exception 'INVALID_BACKUP_ARRAY' using errcode='22023';
    end if;
  end loop;
  if pg_catalog.jsonb_array_length(p_document->'profiles')<>1
    or pg_catalog.jsonb_typeof(p_document->'profiles'->0->'id') is distinct from 'string'
    or p_document->'profiles'->0->>'id' is distinct from p_profile
    or pg_catalog.jsonb_typeof(p_document->'profiles'->0->'name') is distinct from 'string' then
    raise exception 'BACKUP_OWNER_MISMATCH' using errcode='42501';
  end if;
  foreach v_field in array array['sets','activities','sports','bodyStats','plans'] loop
    if exists(select 1 from pg_catalog.jsonb_array_elements(p_document->v_field) as r(row)
      where pg_catalog.jsonb_typeof(r.row->'profileId') is distinct from 'string'
        or r.row->>'profileId' is distinct from p_profile) then
      raise exception 'BACKUP_OWNER_MISMATCH' using errcode='42501';
    end if;
  end loop;
  -- Nested records/plan versions/recovery evidence must not contain another
  -- owner's data or any auth-shaped field. JSON path recursively visits only
  -- object nodes; field names inside *string values* such as notes are harmless.
  if exists(select 1 from pg_catalog.jsonb_path_query(p_document,'strict $.** ? (@.type() == "object")') as n(obj)
    cross join lateral pg_catalog.jsonb_each(n.obj) as k(key,value)
    where (pg_catalog.lower(pg_catalog.replace(pg_catalog.replace(k.key,'_',''),'-',''))='profileid'
      and (pg_catalog.jsonb_typeof(k.value) is distinct from 'string' or k.value is distinct from pg_catalog.to_jsonb(p_profile)))
      or (pg_catalog.lower(pg_catalog.replace(pg_catalog.replace(k.key,'_',''),'-',''))='ownerid'
      and (pg_catalog.jsonb_typeof(k.value) is distinct from 'string' or k.value is distinct from pg_catalog.to_jsonb(p_uid::text)))
      or pg_catalog.lower(pg_catalog.replace(pg_catalog.replace(k.key,'_',''),'-',''))=any(
        array['accesstoken','refreshtoken','anonkey','servicekey','servicerolekey','apikey','authorization','password','passphrase','roomkey','credential','credentials','jwt','token','secret'])) then
    raise exception 'BACKUP_OWNER_OR_CREDENTIAL_MISMATCH' using errcode='42501';
  end if;
  foreach v_field in array array['sets','sports','bodyStats'] loop
    for v_row in select value from pg_catalog.jsonb_array_elements(p_document->v_field) loop
      if v_row ? 'day' then
        v_day:=v_row->>'day';
        if pg_catalog.jsonb_typeof(v_row->'day') is distinct from 'string'
          or v_day !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or pg_catalog.left(v_day,4)='0000' then
          raise exception 'INVALID_BACKUP_DAY' using errcode='22023';
        end if;
        begin
          if pg_catalog.to_char(v_day::date,'YYYY-MM-DD')<>v_day then
            raise exception 'INVALID_BACKUP_DAY' using errcode='22023';
          end if;
        exception when datetime_field_overflow or invalid_datetime_format then
          raise exception 'INVALID_BACKUP_DAY' using errcode='22023';
        end;
      end if;
    end loop;
  end loop;
  for v_row in select value from pg_catalog.jsonb_array_elements(p_document->'plans') loop
    if v_row->>'entryType'='planScheme' and v_row ? 'days' then
      if pg_catalog.jsonb_typeof(v_row->'days') is distinct from 'object' then
        raise exception 'INVALID_BACKUP_PLAN' using errcode='22023';
      end if;
      if exists(select 1 from pg_catalog.jsonb_each(v_row->'days') as d(key,day)
        where pg_catalog.jsonb_typeof(d.day) is distinct from 'object'
          or (d.day ? 'moves' and pg_catalog.jsonb_typeof(d.day->'moves') is distinct from 'array')) then
        raise exception 'INVALID_BACKUP_PLAN' using errcode='22023';
      end if;
      if exists(select 1 from pg_catalog.jsonb_each(v_row->'days') as d(key,day)
        cross join lateral pg_catalog.jsonb_array_elements(coalesce(d.day->'moves','[]'::jsonb)) as m(move)
        where pg_catalog.jsonb_typeof(m.move) is distinct from 'object'
          or pg_catalog.jsonb_typeof(m.move->'id') is distinct from 'string'
          or pg_catalog.btrim(m.move->>'id')='') then
        raise exception 'INVALID_BACKUP_PLAN' using errcode='22023';
      end if;
    end if;
  end loop;
  if pg_catalog.jsonb_typeof(p_document->'_tombstones') is distinct from 'object' then
    raise exception 'INVALID_BACKUP_TOMBSTONES' using errcode='22023';
  end if;
  if exists(select 1 from pg_catalog.jsonb_each(p_document->'_tombstones') as t(key,tomb)
    where pg_catalog.btrim(t.key)='' or pg_catalog.char_length(t.key)>1024 or t.key ~ '[[:cntrl:]]'
      or pg_catalog.jsonb_typeof(t.tomb) is distinct from 'object'
      or t.tomb->'deleted' is distinct from 'true'::jsonb
      or pg_catalog.jsonb_typeof(t.tomb->'kind') is distinct from 'string'
      or not(t.tomb->>'kind'=any(v_kinds))
      -- The sole live verified account profile cannot simultaneously be a
      -- deleted profile, nor can a different profile be silently carried.
      or t.tomb->>'kind'='profile'
      or (t.tomb ? 'updatedAt' and pg_catalog.jsonb_typeof(t.tomb->'updatedAt') is distinct from 'string')) then
    raise exception 'INVALID_BACKUP_TOMBSTONES' using errcode='22023';
  end if;
  if p_document ? '_syncPending' then
    if pg_catalog.jsonb_typeof(p_document->'_syncPending') is distinct from 'object' then
      raise exception 'INVALID_BACKUP_METADATA' using errcode='22023';
    end if;
    if exists(select 1 from pg_catalog.jsonb_each(p_document->'_syncPending') as m(key,val)
      where not(pg_catalog.split_part(m.key,':',1)=any(v_kinds))
       or pg_catalog.btrim(pg_catalog.substr(m.key,pg_catalog.strpos(m.key,':')+1))=''
       or pg_catalog.strpos(m.key,':')=0 or pg_catalog.char_length(m.key)>1033 or m.key ~ '[[:cntrl:]]'
       or m.val is distinct from 'true'::jsonb) then
      raise exception 'INVALID_BACKUP_METADATA' using errcode='22023';
    end if;
  end if;
  if p_document ? '_syncVersions' then
    if pg_catalog.jsonb_typeof(p_document->'_syncVersions') is distinct from 'object' then
      raise exception 'INVALID_BACKUP_METADATA' using errcode='22023';
    end if;
    if exists(select 1 from pg_catalog.jsonb_each(p_document->'_syncVersions') as m(key,val)
      where pg_catalog.split_part(m.key,':',1) not in ('profile','movement')
       or pg_catalog.btrim(pg_catalog.substr(m.key,pg_catalog.strpos(m.key,':')+1))=''
       or pg_catalog.strpos(m.key,':')=0 or pg_catalog.char_length(m.key)>1033 or m.key ~ '[[:cntrl:]]'
       or pg_catalog.jsonb_typeof(m.val) is distinct from 'string'
       or pg_catalog.char_length(m.val#>>'{}')>256 or (m.val#>>'{}') ~ '[[:cntrl:]]') then
      raise exception 'INVALID_BACKUP_METADATA' using errcode='22023';
    end if;
  end if;
end $$;
revoke all on function easy_private.lite_backup_validate(jsonb,uuid,text) from public,anon,authenticated,service_role;

create function public.easy_v3_lite_backup_get() returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_profile text; v_snapshot easy_private.lite_backup_snapshots%rowtype;
begin
  v_profile:=easy_private.lite_backup_lock_owner(v_uid);
  select * into v_snapshot from easy_private.lite_backup_snapshots where owner_id=v_uid;
  if not found then
    return pg_catalog.jsonb_build_object('owner_id',v_uid,'revision','0','document',null);
  end if;
  if v_snapshot.profile_id is distinct from v_profile then
    raise exception 'BACKUP_PROFILE_CHANGED' using errcode='42501';
  end if;
  return pg_catalog.jsonb_build_object('owner_id',v_uid,'revision',v_snapshot.revision::text,'document',v_snapshot.document);
end $$;

create function public.easy_v3_lite_backup_put(p_expected_revision text,p_operation_id uuid,p_document jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_profile text; v_expected bigint; v_current bigint:=0;
  v_digest bytea; v_snapshot easy_private.lite_backup_snapshots%rowtype; v_receipt easy_private.lite_backup_receipts%rowtype;
  v_status text; v_result bigint;
begin
  v_profile:=easy_private.lite_backup_lock_owner(v_uid);
  if p_expected_revision is null or p_expected_revision !~ '^(0|[1-9][0-9]{0,18})$'
    or p_operation_id is null then
    raise exception 'INVALID_BACKUP_OPERATION' using errcode='22023';
  end if;
  begin
    v_expected:=p_expected_revision::bigint;
  exception when numeric_value_out_of_range then
    raise exception 'INVALID_BACKUP_REVISION' using errcode='22023';
  end;
  perform easy_private.lite_backup_validate(p_document,v_uid,v_profile);
  v_digest:=pg_catalog.sha256(pg_catalog.convert_to(p_document::text,'UTF8'));
  select * into v_snapshot from easy_private.lite_backup_snapshots where owner_id=v_uid;
  if found then
    if v_snapshot.profile_id is distinct from v_profile then
      raise exception 'BACKUP_PROFILE_CHANGED' using errcode='42501';
    end if;
    v_current:=v_snapshot.revision;
  end if;
  select * into v_receipt from easy_private.lite_backup_receipts where owner_id=v_uid and operation_id=p_operation_id;
  if found then
    if v_receipt.profile_id is distinct from v_profile
      or v_receipt.expected_revision<>v_expected or v_receipt.document_digest<>v_digest then
      raise exception 'BACKUP_OPERATION_ID_CONFLICT' using errcode='22023';
    end if;
    v_status:=case when v_receipt.outcome='applied' then 'already' else 'conflict' end;
    -- Returning the *latest* revision for a successful historic retry would
    -- let a stale client overwrite a newer backup unseen. Return its own ACK.
    v_result:=case when v_status='already' then v_receipt.result_revision else v_current end;
    return pg_catalog.jsonb_build_object('owner_id',v_uid,'revision',v_result::text,'status',v_status,'operation_id',p_operation_id);
  end if;
  -- Bound new operation receipt abuse. Replays above remain idempotent even
  -- at the daily cap; no rejected operation can change the stored snapshot.
  if (select count(*) from easy_private.lite_backup_receipts
       where owner_id=v_uid and created_at>pg_catalog.clock_timestamp()-interval '24 hours')>=2000 then
    raise exception 'BACKUP_RATE_LIMIT' using errcode='54000';
  end if;
  if v_expected<>v_current then
    v_status:='conflict'; v_result:=v_current;
  else
    if v_current=9223372036854775807 then
      raise exception 'BACKUP_REVISION_EXHAUSTED' using errcode='54000';
    end if;
    v_status:='applied'; v_result:=v_current+1;
    insert into easy_private.lite_backup_snapshots(owner_id,profile_id,revision,document)
      values(v_uid,v_profile,v_result,p_document)
      on conflict(owner_id) do update set revision=excluded.revision,document=excluded.document,
        updated_at=pg_catalog.clock_timestamp();
  end if;
  insert into easy_private.lite_backup_receipts(owner_id,operation_id,profile_id,expected_revision,document_digest,outcome,result_revision)
    values(v_uid,p_operation_id,v_profile,v_expected,v_digest,v_status,v_result);
  return pg_catalog.jsonb_build_object('owner_id',v_uid,'revision',v_result::text,'status',v_status,'operation_id',p_operation_id);
end $$;
revoke all on function public.easy_v3_lite_backup_get(),public.easy_v3_lite_backup_put(text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.easy_v3_lite_backup_get(),public.easy_v3_lite_backup_put(text,uuid,jsonb) to authenticated;
commit;
