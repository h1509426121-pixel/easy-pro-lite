-- Separate cutover evidence. The application records readiness only after
-- successful merge, local write-back and upload acknowledgments; no room
-- is automatically closed by the client. DBA closes only after both devices
-- have verified the original pair through their own accounts.
begin;
alter table easy_private.lite_v5_pair_members add column required_rev bigint;
alter table easy_private.lite_v5_pair_members add column ready_at timestamptz;
alter table easy_private.lite_v5_pair_members add column ready_rev bigint;

create or replace function public.easy_v5_pair_join(p_profile_ids text[])
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare p record; v_ids text[]; v_head bigint;
begin
 select * into p from easy_private.lite_v5_member(false);
 select pg_catalog.array_agg(x order by x) into v_ids from pg_catalog.unnest(p_profile_ids) x;
 if v_ids is distinct from p.profiles then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';end if;
 select coalesce(pg_catalog.max(i.rev),0) into v_head from public.easy_lite_items i where i.room_key=p.room_key;
 update easy_private.lite_v5_pair_members m set consented_at=coalesce(m.consented_at,pg_catalog.clock_timestamp()),
   required_rev=coalesce(m.required_rev,v_head)
   where m.user_id=auth.uid() and m.pair_id=p.pair_id;
 return public.easy_v5_pair_info();
end $$;

create function public.easy_v5_pair_ready(p_pair_id uuid,p_cursor bigint)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare p record; v_head bigint;
begin
 select * into p from easy_private.lite_v5_member(true);
 if p.pair_id is distinct from p_pair_id or p_cursor is null or p_cursor<0 then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';end if;
 select coalesce(pg_catalog.max(i.rev),0) into v_head from public.easy_lite_items i where i.room_key=p.room_key;
 update easy_private.lite_v5_pair_members m set ready_at=coalesce(m.ready_at,pg_catalog.clock_timestamp()),ready_rev=greatest(coalesce(m.ready_rev,0),p_cursor)
   where m.user_id=auth.uid() and m.pair_id=p.pair_id and m.required_rev is not null and p_cursor>=m.required_rev and p_cursor<=v_head;
 if not found then raise exception 'PAIR_NOT_AUTHORIZED' using errcode='42501';end if;
 return true;
end $$;
revoke all on function public.easy_v5_pair_ready(uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.easy_v5_pair_ready(uuid,bigint) to authenticated;
commit;
