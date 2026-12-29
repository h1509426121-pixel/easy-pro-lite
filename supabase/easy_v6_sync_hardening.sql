-- Additive server-side hardening for easy_private.easy_lite_push_v5_impl.
-- Safe for mixed-version clients (legacy room key, V5 pair session, and V6 device proof):
-- 1) Never overwrite a live child record belonging to a different profileId with the same ID.
-- 2) Never resurrect a deleted UUID-keyed record (set/sport/scheme) via an older client's fast clock.
-- Both guards preserve the existing row (kept + 1) instead of rejecting the entire batch.
begin;

create or replace function easy_private.easy_lite_push_v5_impl(p_room_key text, p_items jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_item jsonb;
  v_kind text;
  v_id text;
  v_updated text;
  v_deleted boolean;
  v_payload jsonb;
  v_existing text;
  v_existing_deleted boolean;
  v_existing_payload jsonb;
  v_existing_owner text;
  v_incoming_owner text;
  v_iso_re constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:?[0-9]{2})$';
  v_applied integer := 0;
  v_kept integer := 0;
begin
  if p_room_key is null or length(p_room_key) < 8 then
    raise exception 'room_key 无效';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'p_items 必须是数组';
  end if;
  -- 同一房间的写入串行化，保证 rev 游标不留空洞。
  perform pg_advisory_xact_lock(hashtext('easy_lite:' || p_room_key));
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_kind := v_item->>'kind';
    v_id := v_item->>'id';
    v_updated := coalesce(v_item->>'updatedAt', '');
    v_deleted := coalesce((v_item->>'deleted')::boolean, false);
    v_payload := case when v_deleted then null else v_item->'payload' end;
    if v_kind is null or v_id is null or v_kind not in ('profile', 'movement', 'set', 'sport', 'body', 'scheme') then
      raise exception '条目无效：%', coalesce(v_id, '<无 id>');
    end if;
    select i.updated_at, i.deleted, i.payload
      into v_existing, v_existing_deleted, v_existing_payload
      from public.easy_lite_items i
      where i.room_key = p_room_key and i.kind = v_kind and i.item_id = v_id;
    if not found then
      insert into public.easy_lite_items (room_key, kind, item_id, payload, deleted, updated_at, rev)
      values (p_room_key, v_kind, v_id, v_payload, v_deleted, v_updated, nextval('public.easy_lite_rev_seq'));
      v_applied := v_applied + 1;
    elsif v_kind in ('set', 'sport', 'scheme')
      and coalesce(v_existing_deleted, false)
      and not v_deleted
      and v_existing is not null
      and v_existing ~ v_iso_re then
      v_kept := v_kept + 1;
    elsif public.easy_lite_is_newer(v_updated, v_existing) then
      v_existing_owner := v_existing_payload->>'profileId';
      v_incoming_owner := v_payload->>'profileId';
      if v_kind in ('set', 'sport', 'body', 'scheme')
        and not v_deleted
        and not coalesce(v_existing_deleted, true)
        and v_existing_owner is not null and v_existing_owner <> ''
        and v_incoming_owner is not null and v_incoming_owner <> ''
        and v_existing_owner is distinct from v_incoming_owner then
        v_kept := v_kept + 1;
      else
        update public.easy_lite_items
          set payload = v_payload, deleted = v_deleted, updated_at = v_updated, rev = nextval('public.easy_lite_rev_seq')
          where room_key = p_room_key and kind = v_kind and item_id = v_id;
        v_applied := v_applied + 1;
      end if;
    else
      v_kept := v_kept + 1;
    end if;
  end loop;
  return jsonb_build_object('applied', v_applied, 'kept', v_kept);
end;
$function$;

revoke all on function easy_private.easy_lite_push_v5_impl(text, jsonb) from public, anon, authenticated, service_role;

commit;
