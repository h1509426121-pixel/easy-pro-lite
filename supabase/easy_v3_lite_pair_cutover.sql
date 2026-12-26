-- TARGETED CUTOVER CANDIDATE ONLY. Run in isolation first; never seed real IDs
-- here. Requires exact existing easy_lite_sync.sql + easy_v3_lite_pair.sql.
-- Installation alone protects NO room; a later separately approved admin action
-- calls easy_private.lite_pair_protect_room after independently verifying both
-- members' identities/consent and draining pre-install legacy in-flight calls.
-- No item mutation/re-key/revision, sequence reset, or migration of user data.
begin;

-- Refuse unexpected identities, signatures, overloads, ownership or consumers
-- rather than silently replacing arbitrary deployed code or breaking extra roles.
do $$
declare v_owner oid:=current_user::regrole::oid;
begin
 if pg_catalog.to_regprocedure('public.easy_lite_pull(text,bigint)') is null
  or pg_catalog.to_regprocedure('public.easy_lite_push(text,jsonb)') is null
  or pg_catalog.to_regprocedure('public.easy_v3_lite_pair_pull(text,bigint)') is null
  or pg_catalog.to_regprocedure('public.easy_v3_lite_pair_push(text,jsonb)') is null
  or pg_catalog.to_regprocedure('easy_private.lite_pair_assert_member(text)') is null
  or pg_catalog.to_regclass('easy_private.lite_pair_memberships') is null
  or pg_catalog.to_regclass('public.easy_lite_items') is null
  or pg_catalog.to_regclass('public.easy_lite_rev_seq') is null
  or (select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname in ('easy_lite_pull','easy_lite_push'))<>2
 then raise exception 'PAIR_CUTOVER_UNEXPECTED_SCHEMA'; end if;
 if exists(select 1 from pg_catalog.pg_proc p where p.oid in(
     'public.easy_lite_pull(text,bigint)'::regprocedure,'public.easy_lite_push(text,jsonb)'::regprocedure,
     'public.easy_v3_lite_pair_pull(text,bigint)'::regprocedure,'public.easy_v3_lite_pair_push(text,jsonb)'::regprocedure)
     and (p.proowner<>v_owner or not p.prosecdef))
  or pg_catalog.pg_get_function_result('public.easy_lite_pull(text,bigint)'::regprocedure)
     <> 'TABLE(kind text, item_id text, payload jsonb, deleted boolean, updated_at text, rev bigint)'
  or pg_catalog.pg_get_function_result('public.easy_lite_push(text,jsonb)'::regprocedure)<>'jsonb'
  or exists(select 1 from pg_catalog.pg_proc p
       cross join lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) acl
       left join pg_catalog.pg_roles r on r.oid=acl.grantee
       where p.oid in('public.easy_lite_pull(text,bigint)'::regprocedure,'public.easy_lite_push(text,jsonb)'::regprocedure)
       and acl.grantee<>0 and acl.grantee<>p.proowner
       and r.rolname not in('anon','authenticated','service_role'))
 then raise exception 'PAIR_CUTOVER_UNREVIEWED_RPC_CONTRACT'; end if;
 -- SQL-standard bodies can bind to original function OIDs. Refuse extra
 -- direct dependents; the separate deployment review must also inspect any
 -- dynamic SQL or untracked PL/pgSQL callers before migration.
 if exists(select 1 from pg_catalog.pg_depend d where d.refclassid='pg_catalog.pg_proc'::regclass
      and d.refobjid in('public.easy_lite_pull(text,bigint)'::regprocedure,'public.easy_lite_push(text,jsonb)'::regprocedure)
      and d.classid='pg_catalog.pg_proc'::regclass)
 then raise exception 'PAIR_CUTOVER_UNREVIEWED_DEPENDENTS'; end if;
end $$;

-- Preserve whether existing service-role *RPC* was allowed for unrelated
-- rooms. Direct table/sequence access is removed, including column-level
-- grants and BYPASSRLS service role; review direct consumers before installation.
create temporary table lite_cutover_acl_snapshot on commit drop as
select pg_catalog.has_function_privilege('service_role','public.easy_lite_pull(text,bigint)','EXECUTE') as service_pull,
       pg_catalog.has_function_privilege('service_role','public.easy_lite_push(text,jsonb)','EXECUTE') as service_push;

create table easy_private.lite_pair_gate_epoch (
  singleton boolean primary key check(singleton),
  generation bigint not null check(generation>=0)
);
insert into easy_private.lite_pair_gate_epoch values(true,0);
alter table easy_private.lite_pair_gate_epoch enable row level security;
revoke all on easy_private.lite_pair_gate_epoch from public,anon,authenticated,service_role;

-- Immutable deny registry survives revocation/deletion of a membership or
-- account. Room and member ids are not secrets, but the list is never public.
-- Opaque approval refs link to independent reviewed evidence; SQL verifies the
-- inputs/account state, not the human's actual informed consent.
create table easy_private.lite_protected_rooms (
  room_key text primary key check(pg_catalog.char_length(room_key) between 8 and 256),
  member_a uuid not null,
  member_b uuid not null check(member_a<>member_b),
  approval_ref_a text not null check(approval_ref_a ~ '^[A-Za-z0-9._:-]{8,96}$'),
  approval_ref_b text not null check(approval_ref_b ~ '^[A-Za-z0-9._:-]{8,96}$' and approval_ref_b<>approval_ref_a),
  activated_at timestamptz not null default pg_catalog.clock_timestamp()
);
alter table easy_private.lite_protected_rooms enable row level security;
revoke all on easy_private.lite_protected_rooms from public,anon,authenticated,service_role;

-- All new adapters/wrappers lock this single row FOR SHARE before admission.
-- An activation updates it first; concurrent requests wait, and a stale
-- REPEATABLE READ/SERIALIZABLE snapshot fails with 40001 rather than using a
-- pre-activation absence of a protected-room row. The lock is shared between
-- ordinary operations; only rare admin activation takes an exclusive row lock.
create function easy_private.lite_pair_gate_share()
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
 perform 1 from easy_private.lite_pair_gate_epoch g where g.singleton for share;
 if not found then raise exception 'PAIR_GATE_UNAVAILABLE' using errcode='42501'; end if;
end $$;
revoke all on function easy_private.lite_pair_gate_share() from public,anon,authenticated,service_role;

create function easy_private.lite_pair_protect_trigger()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare v_n integer;
begin
 if TG_OP<>'INSERT' then raise exception 'PAIR_FENCE_IRREVERSIBLE' using errcode='42501'; end if;
 if new.room_key is null or pg_catalog.char_length(new.room_key) not between 8 and 256
   or new.member_a is null or new.member_b is null or new.member_a=new.member_b
   or new.approval_ref_a is null or new.approval_ref_b is null or new.approval_ref_a=new.approval_ref_b
   or new.approval_ref_a !~ '^[A-Za-z0-9._:-]{8,96}$'
   or new.approval_ref_b !~ '^[A-Za-z0-9._:-]{8,96}$'
 then raise exception 'PAIR_REVIEW_REQUIRED' using errcode='42501'; end if;
 -- Lock order: gate -> legacy room -> accounts -> users -> sessions ->
 -- memberships. Exclusive gate means no admitted adapter remains in flight.
 update easy_private.lite_pair_gate_epoch set generation=generation+1 where singleton;
 if not found then raise exception 'PAIR_GATE_UNAVAILABLE' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('easy_lite:'||new.room_key));
 perform 1 from easy_private.accounts a where a.user_id in (new.member_a,new.member_b)
   and a.active and not a.must_change_password order by a.user_id for share;
 get diagnostics v_n=row_count;
 if v_n<>2 then raise exception 'PAIR_REVIEW_REQUIRED' using errcode='42501'; end if;
 perform 1 from auth.users u where u.id in (new.member_a,new.member_b)
   and u.is_anonymous is false order by u.id for share;
 get diagnostics v_n=row_count;
 if v_n<>2 then raise exception 'PAIR_REVIEW_REQUIRED' using errcode='42501'; end if;
 perform 1 from auth.sessions s where s.user_id in (new.member_a,new.member_b)
   and (s.not_after is null or s.not_after>pg_catalog.statement_timestamp()) order by s.user_id,s.id for share;
 if not exists(select 1 from auth.sessions s where s.user_id=new.member_a
       and (s.not_after is null or s.not_after>pg_catalog.statement_timestamp()))
   or not exists(select 1 from auth.sessions s where s.user_id=new.member_b
       and (s.not_after is null or s.not_after>pg_catalog.statement_timestamp()))
 then raise exception 'PAIR_REVIEW_REQUIRED' using errcode='42501'; end if;
 perform 1 from easy_private.lite_pair_memberships m where m.room_key=new.room_key
   and m.user_id in(new.member_a,new.member_b) order by m.user_id for share;
 get diagnostics v_n=row_count;
 if v_n<>2 or (select count(*) from easy_private.lite_pair_memberships m where m.room_key=new.room_key)<>2
 then raise exception 'PAIR_REVIEW_REQUIRED' using errcode='42501'; end if;
 return new;
end $$;
revoke all on function easy_private.lite_pair_protect_trigger() from public,anon,authenticated,service_role;
create trigger lite_pair_protect_insert before insert on easy_private.lite_protected_rooms
 for each row execute function easy_private.lite_pair_protect_trigger();
create trigger lite_pair_protect_immutable before update or delete on easy_private.lite_protected_rooms
 for each row execute function easy_private.lite_pair_protect_trigger();
create trigger lite_pair_protect_no_truncate before truncate on easy_private.lite_protected_rooms
 for each statement execute function easy_private.lite_pair_protect_trigger();

create function easy_private.lite_pair_protect_room(p_room_key text,p_member_a uuid,p_member_b uuid,p_approval_ref_a text,p_approval_ref_b text)
returns void language sql volatile security invoker set search_path='' as $$
 insert into easy_private.lite_protected_rooms(room_key,member_a,member_b,approval_ref_a,approval_ref_b)
 values(p_room_key,p_member_a,p_member_b,p_approval_ref_a,p_approval_ref_b)
$$;
revoke all on function easy_private.lite_pair_protect_room(text,uuid,uuid,text,text) from public,anon,authenticated,service_role;

-- Move exact old function OIDs/bodies to the already nonexposed namespace:
-- retain their item semantics, revisions, cursors, and conflict handling. No
-- client-controlled escape flag/GUC. Public names become new fenced adapters.
alter function public.easy_lite_pull(text,bigint) set schema easy_private;
alter function public.easy_lite_push(text,jsonb) set schema easy_private;
revoke all on function easy_private.easy_lite_pull(text,bigint),easy_private.easy_lite_push(text,jsonb) from public,anon,authenticated,service_role;
alter table public.easy_lite_items enable row level security;
revoke all on table public.easy_lite_items from public,anon,authenticated,service_role;
revoke select(room_key,kind,item_id,payload,deleted,updated_at,rev),
       insert(room_key,kind,item_id,payload,deleted,updated_at,rev),
       update(room_key,kind,item_id,payload,deleted,updated_at,rev),
       references(room_key,kind,item_id,payload,deleted,updated_at,rev)
       on table public.easy_lite_items from public,anon,authenticated,service_role;
revoke all on sequence public.easy_lite_rev_seq from public,anon,authenticated,service_role;

create function public.easy_lite_pull(p_room_key text,p_rev bigint default 0)
returns table(kind text,item_id text,payload jsonb,deleted boolean,updated_at text,rev bigint)
language plpgsql volatile security definer set search_path='' as $$
begin
 perform easy_private.lite_pair_gate_share();
 if exists(select 1 from easy_private.lite_protected_rooms p where p.room_key=p_room_key)
 then raise exception 'ROOM_REQUIRES_PROTECTED_PAIR' using errcode='42501'; end if;
 return query select q.kind,q.item_id,q.payload,q.deleted,q.updated_at,q.rev
   from easy_private.easy_lite_pull(p_room_key,p_rev) q;
end $$;
create function public.easy_lite_push(p_room_key text,p_items jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
 perform easy_private.lite_pair_gate_share();
 if exists(select 1 from easy_private.lite_protected_rooms p where p.room_key=p_room_key)
 then raise exception 'ROOM_REQUIRES_PROTECTED_PAIR' using errcode='42501'; end if;
 return easy_private.easy_lite_push(p_room_key,p_items);
end $$;
revoke all on function public.easy_lite_pull(text,bigint),public.easy_lite_push(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.easy_lite_pull(text,bigint),public.easy_lite_push(text,jsonb) to anon,authenticated;
do $$
begin
 if (select service_pull from pg_temp.lite_cutover_acl_snapshot) then
   grant execute on function public.easy_lite_pull(text,bigint) to service_role;
 end if;
 if (select service_push from pg_temp.lite_cutover_acl_snapshot) then
   grant execute on function public.easy_lite_push(text,jsonb) to service_role;
 end if;
end $$;

create function easy_private.lite_pair_check_verified_actor(p_room_key text)
returns void language plpgsql volatile security invoker set search_path='' as $$
declare p easy_private.lite_protected_rooms%rowtype;
begin
 -- The caller already holds the gate. A later accidental third membership
 -- cannot expand a protected room beyond the independently reviewed pair.
 select * into p from easy_private.lite_protected_rooms r where r.room_key=p_room_key;
 if found and (auth.uid() is null or auth.uid() not in(p.member_a,p.member_b)
      or not exists(select 1 from auth.users u where u.id=auth.uid() and u.is_anonymous is false))
 then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501'; end if;
 -- Locks active account -> actual current session -> membership. Revocation
 -- remains effective even when the permanent deny registry retains both IDs.
 perform easy_private.lite_pair_assert_member(p_room_key);
end $$;
revoke all on function easy_private.lite_pair_check_verified_actor(text) from public,anon,authenticated,service_role;

create or replace function public.easy_v3_lite_pair_pull(p_room_key text,p_rev bigint default 0)
returns table(kind text,item_id text,payload jsonb,deleted boolean,updated_at text,rev bigint)
language plpgsql volatile security definer set search_path='' as $$
begin
 perform easy_private.lite_pair_gate_share();
 perform easy_private.lite_pair_check_verified_actor(p_room_key);
 return query select q.kind,q.item_id,q.payload,q.deleted,q.updated_at,q.rev
   from easy_private.easy_lite_pull(p_room_key,p_rev) q;
end $$;
create or replace function public.easy_v3_lite_pair_push(p_room_key text,p_items jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
 perform easy_private.lite_pair_gate_share();
 perform easy_private.lite_pair_check_verified_actor(p_room_key);
 return easy_private.easy_lite_push(p_room_key,p_items);
end $$;
revoke all on function public.easy_v3_lite_pair_pull(text,bigint),public.easy_v3_lite_pair_push(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.easy_v3_lite_pair_pull(text,bigint),public.easy_v3_lite_pair_push(text,jsonb) to authenticated;

-- Fail closed if ownership or inherited privileges defeat the revocations.
do $$
declare v_role text;
begin
 foreach v_role in array array['anon','authenticated','service_role'] loop
   if pg_catalog.has_function_privilege(v_role,'easy_private.easy_lite_pull(text,bigint)','EXECUTE')
     or pg_catalog.has_function_privilege(v_role,'easy_private.easy_lite_push(text,jsonb)','EXECUTE')
     or pg_catalog.has_function_privilege(v_role,'easy_private.lite_pair_protect_room(text,uuid,uuid,text,text)','EXECUTE')
     or pg_catalog.has_table_privilege(v_role,'public.easy_lite_items','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
     or pg_catalog.has_any_column_privilege(v_role,'public.easy_lite_items','SELECT,INSERT,UPDATE,REFERENCES')
     or pg_catalog.has_sequence_privilege(v_role,'public.easy_lite_rev_seq','USAGE,SELECT,UPDATE')
     or pg_catalog.has_table_privilege(v_role,'easy_private.lite_protected_rooms','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
     or pg_catalog.has_table_privilege(v_role,'easy_private.lite_pair_gate_epoch','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
   then raise exception 'PAIR_CUTOVER_INHERITED_CLIENT_PRIVILEGE'; end if;
 end loop;
end $$;

comment on function public.easy_lite_pull(text,bigint) is 'Legacy adapter: protected room IDs always denied; unrelated rooms retain original data protocol.';
comment on function public.easy_lite_push(text,jsonb) is 'Legacy adapter: protected room IDs always denied; unrelated rooms retain original merge protocol.';
comment on table easy_private.lite_protected_rooms is 'Permanent targeted legacy deny registry; rows only after independently reviewed pair identities and consent. No client mutation.';
notify pgrst,'reload schema';
commit;
