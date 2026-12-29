-- Candidate migration: existing pair data remains in-place. No memberships
-- seeded; no production room closed here. Each pre-reviewed member must sign
-- in and affirm the existing two-profile scope. No old key reaches clients.
begin;
create table easy_private.lite_v5_pair_spaces(
  pair_id uuid primary key default gen_random_uuid(),
  legacy_room_key text not null unique check(pg_catalog.char_length(legacy_room_key) between 8 and 256),
  legacy_closed boolean not null default false
);
create table easy_private.lite_v5_pair_members(
  pair_id uuid not null references easy_private.lite_v5_pair_spaces(pair_id) on delete cascade,
  user_id uuid not null unique references easy_private.accounts(user_id) on delete cascade,
  profile_id text not null check(pg_catalog.char_length(profile_id)>0),
  consented_at timestamptz,
  primary key(pair_id,user_id),
  unique(pair_id,profile_id)
);
alter table easy_private.lite_v5_pair_spaces enable row level security;
alter table easy_private.lite_v5_pair_members enable row level security;
revoke all on easy_private.lite_v5_pair_spaces,easy_private.lite_v5_pair_members from public,anon,authenticated,service_role;

-- Move the exact existing sync implementation rather than reimplementing its
-- timestamps, tombstones or ordering. Preserve its public ABI in the adapters.
alter function public.easy_lite_pull(text,bigint) rename to easy_lite_pull_v5_impl;
alter function public.easy_lite_push(text,jsonb) rename to easy_lite_push_v5_impl;
alter function public.easy_lite_pull_v5_impl(text,bigint) set schema easy_private;
alter function public.easy_lite_push_v5_impl(text,jsonb) set schema easy_private;
revoke all on function easy_private.easy_lite_pull_v5_impl(text,bigint),easy_private.easy_lite_push_v5_impl(text,jsonb) from public,anon,authenticated,service_role;

create function easy_private.lite_v5_legacy_gate(p_room_key text)
returns void language plpgsql volatile security definer set search_path='' as $$
declare v_closed boolean;
begin
  -- A protected-room cutover cannot overtake an admitted legacy transaction.
  select s.legacy_closed into v_closed from easy_private.lite_v5_pair_spaces s where s.legacy_room_key=p_room_key for share;
  if coalesce(v_closed,false) then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501'; end if;
end $$;
revoke all on function easy_private.lite_v5_legacy_gate(text) from public,anon,authenticated,service_role;

create function public.easy_lite_pull(p_room_key text,p_rev bigint default 0)
returns table(kind text,item_id text,payload jsonb,deleted boolean,updated_at text,rev bigint)
language plpgsql volatile security definer set search_path='' as $$
begin
 perform easy_private.lite_v5_legacy_gate(p_room_key);
 return query select q.kind,q.item_id,q.payload,q.deleted,q.updated_at,q.rev from easy_private.easy_lite_pull_v5_impl(p_room_key,p_rev) q;
end $$;
create function public.easy_lite_push(p_room_key text,p_items jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
 perform easy_private.lite_v5_legacy_gate(p_room_key);
 return easy_private.easy_lite_push_v5_impl(p_room_key,p_items);
end $$;
revoke all on function public.easy_lite_pull(text,bigint),public.easy_lite_push(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.easy_lite_pull(text,bigint),public.easy_lite_push(text,jsonb) to anon,authenticated,service_role;

-- The account identity comes only from a current non-anonymous Supabase
-- session. No nickname, local roster, old key or caller-supplied user ID
-- grants membership. A roster is checked in addition to authentication.
create function easy_private.lite_v5_member(p_require_consent boolean)
returns table(pair_id uuid,room_key text,member_profile text,consented boolean,profiles text[],legacy_closed boolean)
language plpgsql volatile security definer set search_path='' as $$
declare v_owner uuid:=auth.uid(); v_pair uuid; v_member text; v_consent boolean; v_room text; v_closed boolean; v_profiles text[]; v_live text[];
begin
 if v_owner is null or not coalesce(easy_private.caller_ready(),false)
   or coalesce(auth.jwt()->>'is_anonymous','false')<>'false' then
   raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';
 end if;
 perform 1 from easy_private.accounts a where a.user_id=v_owner for share;
 if not found then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';end if;
 perform 1 from auth.sessions s where s.user_id=v_owner and s.id::text=auth.jwt()->>'session_id'
   and (s.not_after is null or s.not_after>pg_catalog.statement_timestamp()) for share;
 if not found or not coalesce(easy_private.caller_ready(),false) then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';end if;
 select m.pair_id,m.profile_id,m.consented_at is not null into v_pair,v_member,v_consent
   from easy_private.lite_v5_pair_members m where m.user_id=v_owner for update;
 if not found or (p_require_consent and not v_consent) then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';end if;
 select s.legacy_room_key,s.legacy_closed into v_room,v_closed from easy_private.lite_v5_pair_spaces s where s.pair_id=v_pair for share;
 if not found then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';end if;
 select pg_catalog.array_agg(m.profile_id order by m.profile_id) into v_profiles
   from easy_private.lite_v5_pair_members m where m.pair_id=v_pair;
 select pg_catalog.array_agg(i.item_id order by i.item_id) into v_live
   from public.easy_lite_items i where i.room_key=v_room and i.kind='profile' and not i.deleted and i.payload->>'id'=i.item_id;
 if pg_catalog.cardinality(v_profiles) is distinct from 2 or v_profiles is distinct from v_live
   or not coalesce(easy_private.caller_ready(),false) then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';end if;
 return query select v_pair,v_room,v_member,v_consent,v_profiles,v_closed;
end $$;
revoke all on function easy_private.lite_v5_member(boolean) from public,anon,authenticated,service_role;

create function public.easy_v5_pair_info()
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare p record;
begin
 select * into p from easy_private.lite_v5_member(false);
 return pg_catalog.jsonb_build_object('pair_id',p.pair_id,'profile_ids',p.profiles,'own_profile_id',p.member_profile,'consented',p.consented,'legacy_closed',p.legacy_closed);
end $$;

create function public.easy_v5_pair_join(p_profile_ids text[])
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare p record; v_ids text[];
begin
 select * into p from easy_private.lite_v5_member(false);
 select pg_catalog.array_agg(x order by x) into v_ids from pg_catalog.unnest(p_profile_ids) x;
 if v_ids is distinct from p.profiles then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';end if;
 update easy_private.lite_v5_pair_members m set consented_at=coalesce(m.consented_at,pg_catalog.clock_timestamp())
   where m.user_id=auth.uid() and m.pair_id=p.pair_id;
 return public.easy_v5_pair_info();
end $$;

create function public.easy_v5_pair_pull(p_pair_id uuid,p_rev bigint default 0)
returns table(kind text,item_id text,payload jsonb,deleted boolean,updated_at text,rev bigint)
language plpgsql volatile security definer set search_path='' as $$
declare p record;
begin
 select * into p from easy_private.lite_v5_member(true);
 if p.pair_id is distinct from p_pair_id then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';end if;
 return query select q.kind,q.item_id,q.payload,q.deleted,q.updated_at,q.rev from easy_private.easy_lite_pull_v5_impl(p.room_key,p_rev) q;
end $$;

create function public.easy_v5_pair_push(p_pair_id uuid,p_items jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare p record; item jsonb; k text; item_id text; owner_id text; is_deleted boolean;
begin
 select * into p from easy_private.lite_v5_member(true);
 if p.pair_id is distinct from p_pair_id then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';end if;
 if p_items is null or pg_catalog.jsonb_typeof(p_items)<>'array' then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';end if;
 for item in select value from pg_catalog.jsonb_array_elements(p_items) loop
   k:=item->>'kind';item_id:=item->>'id';owner_id:=item->'payload'->>'profileId';
   is_deleted:=coalesce((item->>'deleted')::boolean,false);
   if k='profile' and (is_deleted or not coalesce(item_id=any(p.profiles),false) or item->'payload'->>'id' is distinct from item_id) then
      raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';
   end if;
   if not is_deleted and k in ('set','sport','body','scheme') and not coalesce(owner_id=any(p.profiles),false) then
      raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';
   end if;
   if not is_deleted and k='movement' and owner_id is not null and not (owner_id=any(p.profiles)) then
      raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';
   end if;
 end loop;
 return easy_private.easy_lite_push_v5_impl(p.room_key,p_items);
end $$;
revoke all on function public.easy_v5_pair_info(),public.easy_v5_pair_join(text[]),public.easy_v5_pair_pull(uuid,bigint),public.easy_v5_pair_push(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.easy_v5_pair_info(),public.easy_v5_pair_join(text[]),public.easy_v5_pair_pull(uuid,bigint),public.easy_v5_pair_push(uuid,jsonb) to authenticated;
commit;
