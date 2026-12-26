-- Additive candidate: independently authenticated, explicitly approved
-- compatibility membership for existing Lite-room protocol.
--
-- !!! NOT A PRODUCTION CUTOVER !!!
-- Old public easy_lite_pull/push are deliberately untouched, so existing
-- clients still work and old room-key access remains possible. This migration
-- alone DOES NOT secure an already-public room. Before a protected room is
-- called private, its legacy route must be closed (see docs/cutover).
-- No room/key/user is seeded here, and no membership mutation RPC exists.
begin;

create table easy_private.lite_pair_memberships (
  room_key text not null check(pg_catalog.char_length(room_key) between 8 and 256),
  user_id uuid not null references easy_private.accounts(user_id) on delete cascade,
  approved_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key(room_key,user_id)
);
alter table easy_private.lite_pair_memberships enable row level security;
revoke all on table easy_private.lite_pair_memberships from public,anon,authenticated,service_role;

create function easy_private.lite_pair_assert_member(p_room_key text)
returns void
language plpgsql security definer
set search_path to ''
as $function$
declare
  v_owner uuid := auth.uid();
begin
  -- Authentication is not a grant. Anonymous-auth users have role
  -- authenticated but may never enter paired cloud data.
  if v_owner is null or not coalesce(easy_private.caller_ready(),false)
    or coalesce(auth.jwt()->>'is_anonymous','false') <> 'false'
    or p_room_key is null or pg_catalog.char_length(p_room_key) not between 8 and 256 then
    raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';
  end if;

  -- Lock in consistent account -> current session -> membership order.
  -- 1. Suspend/update account cannot overtake this operation.
  perform 1 from easy_private.accounts a where a.user_id=v_owner for share;
  if not found then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501'; end if;
  -- 2. Session revocation cannot race the operation after authentication.
  perform 1 from auth.sessions s where s.user_id=v_owner
      and s.id::text=auth.jwt()->>'session_id'
      and (s.not_after is null or s.not_after>pg_catalog.statement_timestamp()) for share;
  if not found or not coalesce(easy_private.caller_ready(),false) then
    raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';
  end if;
  -- 3. Keep shared row lock through entire enclosing transaction, both pull
  -- and push. Membership deletion waits for admitted request completion;
  -- requests arriving after deletion are denied. No client-supplied owner,
  -- nickname lookup or possession of room key alone can create a member.
  perform 1 from easy_private.lite_pair_memberships m
    where m.room_key=p_room_key and m.user_id=v_owner for share;
  if not found or not coalesce(easy_private.caller_ready(),false)
      or coalesce(auth.jwt()->>'is_anonymous','false') <> 'false' then
    raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';
  end if;
end
$function$;

revoke all on function easy_private.lite_pair_assert_member(text) from public,anon,authenticated,service_role;

-- The return columns, default cursor, paging, ordering, conflict handling,
-- item IDs, revisions, deletion semantics and payloads are EXACTLY the
-- existing sync RPC protocol. VOLATILE is required for FOR SHARE; do not turn
-- this wrapper into STABLE/GET or the row locks will be prohibited.
create function public.easy_v3_lite_pair_pull(p_room_key text, p_rev bigint default 0)
returns table (kind text, item_id text, payload jsonb, deleted boolean, updated_at text, rev bigint)
language plpgsql volatile security definer
set search_path to ''
as $function$
begin
  perform easy_private.lite_pair_assert_member(p_room_key);
  return query select q.kind,q.item_id,q.payload,q.deleted,q.updated_at,q.rev
    from public.easy_lite_pull(p_room_key,p_rev) q;
end
$function$;

create function public.easy_v3_lite_pair_push(p_room_key text, p_items jsonb)
returns jsonb
language plpgsql volatile security definer
set search_path to ''
as $function$
begin
  perform easy_private.lite_pair_assert_member(p_room_key);
  return public.easy_lite_push(p_room_key,p_items);
end
$function$;

revoke all on function public.easy_v3_lite_pair_pull(text,bigint),public.easy_v3_lite_pair_push(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.easy_v3_lite_pair_pull(text,bigint),public.easy_v3_lite_pair_push(text,jsonb) to authenticated;
comment on table easy_private.lite_pair_memberships is 'Manually reviewed and approved room memberships; no automatic enrollment; full existing room sharing requires each member explicit consent.';
comment on function public.easy_v3_lite_pair_pull(text,bigint) is 'Authenticated allowlisted compatibility route; old legacy route remains insecure until separate verified cutover.';
comment on function public.easy_v3_lite_pair_push(text,jsonb) is 'Authenticated allowlisted compatibility route; unchanged legacy payload/merge protocol after membership gate.';

commit;
