-- Candidate only. Requires existing, verified V2 account + partner grant contract.
-- Additive: no new identity system, no modification of existing tables/RPCs/grants.
-- Keep easy_private out of the Data API exposed schemas. Do not apply blindly.
begin;

do $$
begin
  if pg_catalog.to_regclass('easy_private.accounts') is null
    or pg_catalog.to_regclass('easy_private.partner_grants') is null
    or pg_catalog.to_regprocedure('easy_private.caller_ready()') is null
    or pg_catalog.to_regprocedure('easy_private.can_record(uuid,uuid)') is null then
    raise exception 'Existing V2 account/grant contract required; verify actual deployment before migration';
  end if;
  if not exists(select 1 from information_schema.columns
      where table_schema='easy_private' and table_name='accounts' and column_name='user_id' and data_type='uuid')
    or not exists(select 1 from information_schema.columns
      where table_schema='easy_private' and table_name='partner_grants' and column_name='subject_id' and data_type='uuid')
    or not exists(select 1 from information_schema.columns
      where table_schema='easy_private' and table_name='partner_grants' and column_name='recorder_id' and data_type='uuid') then
    raise exception 'Unexpected V2 account/grant column contract';
  end if;
end $$;

-- Separate append-only inbox for Lite payloads; old full app never sees these
-- records and cannot accidentally coerce native movement/equipment/metric IDs.
-- Explicit CREATE (not IF NOT EXISTS) fails closed on pre-existing names.
create sequence easy_private.lite_partner_entries_seq as bigint;
create table easy_private.lite_partner_entries (
  seq bigint primary key default pg_catalog.nextval('easy_private.lite_partner_entries_seq'::regclass),
  entry_id text not null unique default ('lite-partner:' || pg_catalog.gen_random_uuid()::text),
  owner_id uuid not null references easy_private.accounts(user_id),
  created_by uuid not null references easy_private.accounts(user_id),
  client_id text not null,
  set_data jsonb not null,
  received_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique(owner_id,created_by,client_id),
  constraint lite_partner_distinct_participants check(owner_id<>created_by)
);
alter sequence easy_private.lite_partner_entries_seq owned by easy_private.lite_partner_entries.seq;
create index lite_partner_entries_owner_seq on easy_private.lite_partner_entries(owner_id,seq);
create index lite_partner_entries_rate on easy_private.lite_partner_entries(owner_id,created_by,received_at);
alter table easy_private.lite_partner_entries enable row level security;
revoke all on easy_private.lite_partner_entries from public,anon,authenticated,service_role;
revoke all on sequence easy_private.lite_partner_entries_seq from public,anon,authenticated,service_role;

-- Validate the exact nine transport fields. No lossy conversion to the old
-- gym-map codec, no body/health/ownership data, no unknown nested object.
create function easy_private.lite_partner_validate_set(p_set jsonb) returns jsonb
language plpgsql immutable security invoker set search_path='' as $$
declare v_weight numeric; v_reps numeric; v_mode text; v_day text;
begin
  if p_set is null or pg_catalog.jsonb_typeof(p_set) is distinct from 'object'
    or pg_catalog.octet_length(p_set::text)>8192 then
    raise exception 'INVALID_LITE_SET' using errcode='22023';
  end if;
  if not (p_set ?& array['day','movementId','movementName','equipmentId','mode','weight','reps','perSide','note'])
    or exists(select 1 from pg_catalog.jsonb_object_keys(p_set) as fields(key)
      where not (fields.key=any(array['day','movementId','movementName','equipmentId','mode','weight','reps','perSide','note']))) then
    raise exception 'INVALID_LITE_SET_FIELDS' using errcode='22023';
  end if;
  v_day := p_set->>'day';
  if pg_catalog.jsonb_typeof(p_set->'day') is distinct from 'string'
    or v_day !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or pg_catalog.left(v_day,4)='0000' then
    raise exception 'INVALID_LITE_DAY' using errcode='22023';
  end if;
  begin
    if pg_catalog.to_char(v_day::date,'YYYY-MM-DD')<>v_day then
      raise exception 'INVALID_LITE_DAY' using errcode='22023';
    end if;
  exception when datetime_field_overflow or invalid_datetime_format then
    raise exception 'INVALID_LITE_DAY' using errcode='22023';
  end;
  if pg_catalog.jsonb_typeof(p_set->'movementId') is distinct from 'string'
    or pg_catalog.btrim(p_set->>'movementId')='' or pg_catalog.char_length(p_set->>'movementId')>160
    or (p_set->>'movementId') ~ '[[:cntrl:]]'
    or pg_catalog.jsonb_typeof(p_set->'movementName') is distinct from 'string'
    or pg_catalog.char_length(p_set->>'movementName')>100 or (p_set->>'movementName') ~ '[[:cntrl:]]'
    or pg_catalog.jsonb_typeof(p_set->'equipmentId') is distinct from 'string'
    or pg_catalog.char_length(p_set->>'equipmentId')>100 or (p_set->>'equipmentId') ~ '[[:cntrl:]]'
    or pg_catalog.jsonb_typeof(p_set->'perSide') is distinct from 'boolean'
    or pg_catalog.jsonb_typeof(p_set->'note') is distinct from 'string'
    or pg_catalog.char_length(p_set->>'note')>1000
    or pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(p_set->>'note',pg_catalog.chr(9),''),pg_catalog.chr(10),''),pg_catalog.chr(13),'') ~ '[[:cntrl:]]' then
    raise exception 'INVALID_LITE_TEXT' using errcode='22023';
  end if;
  v_mode := p_set->>'mode';
  if pg_catalog.jsonb_typeof(p_set->'mode') is distinct from 'string'
    or v_mode not in ('total','plates','dumbbell','assisted','bar','body') then
    raise exception 'INVALID_LITE_MODE' using errcode='22023';
  end if;
  if pg_catalog.jsonb_typeof(p_set->'weight') not in ('number','null')
    or pg_catalog.jsonb_typeof(p_set->'reps') not in ('number','null') then
    raise exception 'INVALID_LITE_METRIC_TYPE' using errcode='22023';
  end if;
  v_weight := (p_set->>'weight')::numeric;
  v_reps := (p_set->>'reps')::numeric;
  if (v_weight is null and v_reps is null)
    or (v_weight is not null and (v_weight<0 or v_weight>1.7976931348623157e308::numeric))
    or (v_reps is not null and (v_reps<0 or v_reps>9007199254740991 or v_reps<>pg_catalog.trunc(v_reps)))
    or (v_mode in ('bar','body') and v_weight is not null) then
    raise exception 'INVALID_LITE_METRIC' using errcode='22023';
  end if;
  return p_set;
end $$;
revoke all on function easy_private.lite_partner_validate_set(jsonb) from public,anon,authenticated,service_role;

-- Reuse existing V2 account session checks and exact directed grant. Preserve
-- the existing account-row locking convention (sorted UUID pair). This
-- serializes with revoke/unlink/suspend and all submits to the same owner,
-- so a later committed sequence cannot cause another owner's record loss.
create function public.easy_v2_lite_partner_submit(p_owner uuid,p_client_id text,p_set jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid := auth.uid();
  v_payload jsonb;
  v_row easy_private.lite_partner_entries%rowtype;
begin
  if v_uid is null or not coalesce(easy_private.caller_ready(),false) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  if p_owner is null or p_owner=v_uid then
    raise exception 'INVALID_OWNER' using errcode='22023';
  end if;
  if p_client_id is null or pg_catalog.btrim(p_client_id)='' or pg_catalog.char_length(p_client_id)>128
    or p_client_id ~ '[[:cntrl:]]' then
    raise exception 'INVALID_LITE_CLIENT_ID' using errcode='22023';
  end if;
  if not coalesce(easy_private.can_record(p_owner,v_uid),false) then
    raise exception 'PARTNER_NOT_AUTHORIZED' using errcode='42501';
  end if;
  perform 1 from easy_private.accounts where user_id in(v_uid,p_owner) order by user_id for update;
  if not coalesce(easy_private.caller_ready(),false) or not coalesce(easy_private.can_record(p_owner,v_uid),false) then
    raise exception 'PARTNER_NOT_AUTHORIZED' using errcode='42501';
  end if;
  v_payload := easy_private.lite_partner_validate_set(p_set);
  select e.* into v_row from easy_private.lite_partner_entries e
    where e.owner_id=p_owner and e.created_by=v_uid and e.client_id=p_client_id;
  if found then
    if v_row.set_data <> v_payload then
      raise exception 'LITE_CLIENT_ID_CONFLICT' using errcode='22023';
    end if;
    return pg_catalog.jsonb_build_object('owner_id',p_owner,'entry_id',v_row.entry_id,'duplicate',true);
  end if;
  if (select count(*) from easy_private.lite_partner_entries e
        where e.owner_id=p_owner and e.created_by=v_uid and e.received_at>=pg_catalog.clock_timestamp()-interval '1 day')>=500 then
    raise exception 'LITE_PARTNER_RATE_LIMIT' using errcode='22023';
  end if;
  insert into easy_private.lite_partner_entries(owner_id,created_by,client_id,set_data)
    values(p_owner,v_uid,p_client_id,v_payload) returning * into v_row;
  return pg_catalog.jsonb_build_object('owner_id',p_owner,'entry_id',v_row.entry_id,'duplicate',false);
end $$;
revoke all on function public.easy_v2_lite_partner_submit(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.easy_v2_lite_partner_submit(uuid,text,jsonb) to authenticated;

-- Owner-only result derived from the current authenticated identity, never a
-- supplied owner ID. No profileId is supplied: each device must first explicitly
-- bind this verified account to exactly one local receiving training profile.
-- Decimal text cursors avoid JS Number truncation for PostgreSQL bigint.
create function public.easy_v2_lite_partner_pull(p_after text default '0',p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  v_uid uuid := auth.uid();
  v_after bigint;
  v_rows jsonb;
  v_last bigint;
begin
  if v_uid is null or not coalesce(easy_private.caller_ready(),false) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  if p_after is null or p_after !~ '^(0|[1-9][0-9]{0,18})$' or p_limit is null or p_limit<1 or p_limit>200 then
    raise exception 'INVALID_LITE_CURSOR' using errcode='22023';
  end if;
  if p_after::numeric>9223372036854775807::numeric then
    raise exception 'INVALID_LITE_CURSOR' using errcode='22023';
  end if;
  v_after := p_after::bigint;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'cursor',x.seq::text,'entry_id',x.entry_id,'created_by',x.created_by,'received_at',x.stamp,
    'payload',x.set_data || pg_catalog.jsonb_build_object('id',x.entry_id,'createdAt',x.stamp,'updatedAt',x.stamp))
    order by x.seq),'[]'::jsonb),coalesce(max(x.seq),v_after) into v_rows,v_last
  from (
    select e.*,pg_catalog.to_char(e.received_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as stamp
    from easy_private.lite_partner_entries e where e.owner_id=v_uid and e.seq>v_after
    order by e.seq limit p_limit
  ) x;
  return pg_catalog.jsonb_build_object('owner_id',v_uid,'records',v_rows,'server_cursor',v_last::text);
end $$;
revoke all on function public.easy_v2_lite_partner_pull(text,integer) from public,anon,authenticated,service_role;
grant execute on function public.easy_v2_lite_partner_pull(text,integer) to authenticated;

commit;
