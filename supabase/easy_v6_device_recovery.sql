-- Device recovery is not login impersonation. An anonymous request only
-- creates an expiring display code. A verified owner/operator must approve
-- the precise device code and one existing member. Private device secrets
-- are generated on the device, never embedded or disclosed in the room.
begin;
create table easy_private.lite_v6_device_requests(
 device_hash text primary key check(device_hash ~ '^[a-f0-9]{64}$'),
 code text not null unique check(code ~ '^[a-f0-9]{12}$'),
 pair_id uuid not null references easy_private.lite_v5_pair_spaces(pair_id),
 profile_ids text[] not null check(cardinality(profile_ids)=2),
 expires_at timestamptz not null,
 owner_id uuid references easy_private.accounts(user_id),
 approved_at timestamptz,
 revoked_at timestamptz,
 ready_at timestamptz,
 ready_rev bigint,
 check((approved_at is null)=(owner_id is null))
);
-- Only one active recovery device per existing member. Replacing it requires
-- revocation before a new approval; no silent grant to a third phone.
create unique index lite_v6_one_recovery_device_per_member on easy_private.lite_v6_device_requests(owner_id) where approved_at is not null and revoked_at is null;
alter table easy_private.lite_v6_device_requests enable row level security;
revoke all on easy_private.lite_v6_device_requests from public,anon,authenticated,service_role;
create function easy_private.lite_v6_hash(p_token text)
returns text language plpgsql immutable set search_path='' as $$
begin
 if p_token is null or p_token !~ '^epd6_[a-f0-9]{64}$' then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 return pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_token,'UTF8')),'hex');
end $$;
revoke all on function easy_private.lite_v6_hash(text) from public,anon,authenticated,service_role;

-- Exact room roster, not names or possession of the prior public room key.
-- Locks prevent roster/legacy-cutover racing an admitted grant.
create function easy_private.lite_v6_pair(p_pair uuid)
returns table(room_key text,profiles text[])
language plpgsql volatile security definer set search_path='' as $$
declare v_room text;v_ids text[];v_live text[];
begin
 select s.legacy_room_key into v_room from easy_private.lite_v5_pair_spaces s where s.pair_id=p_pair for share;
 if not found then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 select pg_catalog.array_agg(m.profile_id order by m.profile_id) into v_ids
 from easy_private.lite_v5_pair_members m join easy_private.accounts a on a.user_id=m.user_id
 where m.pair_id=p_pair and a.active and not a.must_change_password;
 select pg_catalog.array_agg(i.item_id order by i.item_id) into v_live from public.easy_lite_items i
 where i.room_key=v_room and i.kind='profile' and not i.deleted and i.payload->>'id'=i.item_id;
 if pg_catalog.cardinality(v_ids) is distinct from 2 or v_ids is distinct from v_live then
  raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';
 end if;
 return query select v_room,v_ids;
end $$;
revoke all on function easy_private.lite_v6_pair(uuid) from public,anon,authenticated,service_role;

create function public.easy_v6_device_request(p_device_hash text,p_profile_ids text[],p_prior_hash text default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_ids text[];v_pair uuid; pair record; req easy_private.lite_v6_device_requests%rowtype;v_code text;v_exp timestamptz;
begin
 if p_device_hash is null or p_device_hash !~ '^[a-f0-9]{64}$' or pg_catalog.cardinality(p_profile_ids) is distinct from 2 then
   raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 select pg_catalog.array_agg(x order by x) into v_ids from pg_catalog.unnest(p_profile_ids) x;
 select m.pair_id into v_pair from easy_private.lite_v5_pair_members m
 group by m.pair_id having pg_catalog.array_agg(m.profile_id order by m.profile_id)=v_ids;
 if not found then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 -- Bound pending enrollment; no exposure of any training rows.
 perform 1 from easy_private.lite_v5_pair_spaces s where s.pair_id=v_pair for update;
 select * into pair from easy_private.lite_v6_pair(v_pair);
 if pair.profiles is distinct from v_ids or (p_prior_hash is not null and p_prior_hash is distinct from pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pair.room_key,'UTF8')),'hex')) then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 select * into req from easy_private.lite_v6_device_requests r where r.device_hash=p_device_hash for update;
 if found then
   if req.pair_id<>v_pair or req.profile_ids is distinct from v_ids or req.revoked_at is not null then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
   if req.approved_at is not null then return pg_catalog.jsonb_build_object('state','approved');end if;
   if req.expires_at>pg_catalog.clock_timestamp() then return pg_catalog.jsonb_build_object('state','pending','code',req.code,'expires_at',req.expires_at);end if;
 end if;
 delete from easy_private.lite_v6_device_requests r where r.pair_id=v_pair and r.approved_at is null and r.expires_at<pg_catalog.clock_timestamp()-interval '1 day';
 if (select count(*) from easy_private.lite_v6_device_requests r where r.pair_id=v_pair and r.approved_at is null and r.expires_at>pg_catalog.clock_timestamp())>=20 then
  raise exception 'DEVICE_REQUEST_LIMIT' using errcode='42501';
 end if;
 v_code:=pg_catalog.substr(pg_catalog.replace(pg_catalog.gen_random_uuid()::text,'-',''),1,12);
 v_exp:=pg_catalog.clock_timestamp()+interval '1 hour';
 insert into easy_private.lite_v6_device_requests(device_hash,code,pair_id,profile_ids,expires_at)
 values(p_device_hash,v_code,v_pair,v_ids,v_exp)
 on conflict(device_hash) do update set code=excluded.code,expires_at=excluded.expires_at
 where easy_private.lite_v6_device_requests.approved_at is null and easy_private.lite_v6_device_requests.revoked_at is null and easy_private.lite_v6_device_requests.pair_id=v_pair;
 if not found then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 return pg_catalog.jsonb_build_object('state','pending','code',v_code,'expires_at',v_exp);
end $$;

-- Administrator only. The displayed code is not a credential. Approve only
-- after verified possession evidence supplied by the corresponding member.
create function easy_private.lite_v6_approve_device(p_code text,p_owner uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare req easy_private.lite_v6_device_requests%rowtype; p record; head bigint;v_pair uuid;
begin
 select r.pair_id into v_pair from easy_private.lite_v6_device_requests r where r.code=p_code;
 if not found then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 select * into p from easy_private.lite_v6_pair(v_pair);
 select * into req from easy_private.lite_v6_device_requests r where r.code=p_code and r.pair_id=v_pair for update;
 if not found or req.revoked_at is not null or req.expires_at<=pg_catalog.clock_timestamp() or req.approved_at is not null or req.profile_ids is distinct from p.profiles then
  raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 perform 1 from easy_private.lite_v5_pair_members m join easy_private.accounts a on a.user_id=m.user_id
 where m.pair_id=v_pair and m.user_id=p_owner and a.active and not a.must_change_password for update of m;
 if not found then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 select coalesce(pg_catalog.max(i.rev),0) into head from public.easy_lite_items i where i.room_key=p.room_key;
 update easy_private.lite_v6_device_requests r set owner_id=p_owner,approved_at=pg_catalog.clock_timestamp() where r.device_hash=req.device_hash;
 update easy_private.lite_v5_pair_members m set consented_at=coalesce(m.consented_at,pg_catalog.clock_timestamp()),
 required_rev=head,ready_at=null,ready_rev=null where m.pair_id=v_pair and m.user_id=p_owner;
 return true;
end $$;
revoke all on function easy_private.lite_v6_approve_device(text,uuid) from public,anon,authenticated,service_role;

create function easy_private.lite_v6_grant(p_token text)
returns table(room_key text,profiles text[],pair_id uuid,owner_id uuid,device_hash text)
language plpgsql volatile security definer set search_path='' as $$
declare h text:=easy_private.lite_v6_hash(p_token); req easy_private.lite_v6_device_requests%rowtype; p record;v_pair uuid;
begin
 select r.pair_id into v_pair from easy_private.lite_v6_device_requests r where r.device_hash=h and r.approved_at is not null and r.revoked_at is null;
 if not found then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 select * into p from easy_private.lite_v6_pair(v_pair);
 select * into req from easy_private.lite_v6_device_requests r where r.device_hash=h and r.pair_id=v_pair and r.approved_at is not null and r.revoked_at is null for share;
 if not found or req.profile_ids is distinct from p.profiles then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 perform 1 from easy_private.lite_v5_pair_members m join easy_private.accounts a on a.user_id=m.user_id
 where m.pair_id=v_pair and m.user_id=req.owner_id and m.consented_at is not null and a.active and not a.must_change_password for share of a;
 if not found then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 return query select p.room_key,p.profiles,v_pair,req.owner_id,h;
end $$;
revoke all on function easy_private.lite_v6_grant(text) from public,anon,authenticated,service_role;

create function public.easy_v6_device_status(p_token text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare req easy_private.lite_v6_device_requests%rowtype;g record;
begin
 select * into req from easy_private.lite_v6_device_requests r where r.device_hash=easy_private.lite_v6_hash(p_token);
 if not found or req.revoked_at is not null then return pg_catalog.jsonb_build_object('state','unknown');end if;
 if req.approved_at is null then
  if req.expires_at<=pg_catalog.clock_timestamp() then return pg_catalog.jsonb_build_object('state','expired');end if;
  return pg_catalog.jsonb_build_object('state','pending','code',req.code,'expires_at',req.expires_at);
 end if;
 select * into g from easy_private.lite_v6_grant(p_token);
 return pg_catalog.jsonb_build_object('state','approved');
end $$;

-- Old room remains untouched for ordinary legacy clients until cutover.
-- Device prefix must never fall through as an arbitrary public room.
create or replace function public.easy_lite_pull(p_room_key text,p_rev bigint default 0)
returns table(kind text,item_id text,payload jsonb,deleted boolean,updated_at text,rev bigint)
language plpgsql volatile security definer set search_path='' as $$
declare v_room text;g record;
begin
 if p_room_key like 'epd6\_%' escape '\' then
  select * into g from easy_private.lite_v6_grant(p_room_key); v_room:=g.room_key;
 else perform easy_private.lite_v5_legacy_gate(p_room_key);v_room:=p_room_key;end if;
 return query select q.kind,q.item_id,q.payload,q.deleted,q.updated_at,q.rev from easy_private.easy_lite_pull_v5_impl(v_room,p_rev) q;
end $$;
create or replace function public.easy_lite_push(p_room_key text,p_items jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare g record;item jsonb;k text;item_id text;owner_id text;is_deleted boolean;
begin
 if p_room_key not like 'epd6\_%' escape '\' then
  perform easy_private.lite_v5_legacy_gate(p_room_key);return easy_private.easy_lite_push_v5_impl(p_room_key,p_items);
 end if;
 select * into g from easy_private.lite_v6_grant(p_room_key);
 if p_items is null or pg_catalog.jsonb_typeof(p_items)<>'array' then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 for item in select value from pg_catalog.jsonb_array_elements(p_items) loop
  k:=item->>'kind';item_id:=item->>'id';owner_id:=item->'payload'->>'profileId';is_deleted:=coalesce((item->>'deleted')::boolean,false);
  if k='profile' and (is_deleted or not coalesce(item_id=any(g.profiles),false) or item->'payload'->>'id' is distinct from item_id) then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
  if not is_deleted and k in ('set','sport','body','scheme') and not coalesce(owner_id=any(g.profiles),false) then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
  if not is_deleted and k='movement' and owner_id is not null and not(owner_id=any(g.profiles)) then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 end loop;
 return easy_private.easy_lite_push_v5_impl(g.room_key,p_items);
end $$;
create function public.easy_v6_device_ready(p_token text,p_cursor bigint)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare g record;v_head bigint;
begin
 select * into g from easy_private.lite_v6_grant(p_token);
 select coalesce(pg_catalog.max(i.rev),0) into v_head from public.easy_lite_items i where i.room_key=g.room_key;
 update easy_private.lite_v5_pair_members m set ready_at=coalesce(m.ready_at,pg_catalog.clock_timestamp()),ready_rev=greatest(coalesce(m.ready_rev,0),p_cursor)
 where m.user_id=g.owner_id and m.pair_id=g.pair_id and m.required_rev is not null and p_cursor>=m.required_rev and p_cursor<=v_head;
 if not found then raise exception 'DEVICE_NOT_AUTHORIZED' using errcode='42501';end if;
 update easy_private.lite_v6_device_requests r set ready_at=coalesce(r.ready_at,pg_catalog.clock_timestamp()),ready_rev=greatest(coalesce(r.ready_rev,0),p_cursor) where r.device_hash=g.device_hash;
 return true;
end $$;
create function public.easy_v6_device_revoke(p_token text)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare g record;
begin
 select * into g from easy_private.lite_v6_grant(p_token);
 update easy_private.lite_v6_device_requests r set revoked_at=pg_catalog.clock_timestamp() where r.device_hash=g.device_hash;
 update easy_private.lite_v5_pair_members m set ready_at=null,ready_rev=null where m.pair_id=g.pair_id and m.user_id=g.owner_id;
 return true;
end $$;
revoke all on function public.easy_v6_device_request(text,text[],text),public.easy_v6_device_status(text),public.easy_v6_device_ready(text,bigint),public.easy_v6_device_revoke(text) from public,anon,authenticated,service_role;
grant execute on function public.easy_v6_device_request(text,text[],text),public.easy_v6_device_status(text),public.easy_v6_device_ready(text,bigint),public.easy_v6_device_revoke(text) to anon,authenticated;
commit;
