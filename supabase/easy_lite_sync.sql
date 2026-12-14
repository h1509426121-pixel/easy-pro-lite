-- Easy Pro · 阶段二：极简按条增量云备份
-- 只新增独立对象：public.easy_lite_items 表 + easy_lite_* 函数；绝不触碰旧表 public.gym_items 与 easy_private.*。
-- 房间隔离：room_key = 客户端自设口令的 SHA-256（十六进制）；不填口令的设备根本不联网。
-- 用法：Supabase → SQL Editor → 粘贴本文件全文 → Run。
-- 时间规则与 src/core/cloudSync.js 的 isNewer 完全一致：
--   任何 ISO 时间戳都新于旧版不透明值（UUID / 32 位哈希）；同为 ISO 时新的胜出；旧值只有完全相同才算一致。

create sequence if not exists public.easy_lite_rev_seq as bigint;

create table if not exists public.easy_lite_items (
  room_key text not null,
  kind text not null check (kind in ('profile', 'movement', 'set', 'sport', 'body', 'scheme')),
  item_id text not null,
  payload jsonb,
  deleted boolean not null default false,
  updated_at text not null default '',
  rev bigint not null default nextval('public.easy_lite_rev_seq'),
  primary key (room_key, kind, item_id),
  constraint easy_lite_items_payload_ck check ((deleted and payload is null) or (not deleted and payload is not null))
);

create index if not exists easy_lite_items_room_rev_idx on public.easy_lite_items (room_key, rev);

create or replace function public.easy_lite_is_newer(p_incoming text, p_existing text)
returns boolean
language sql
immutable
as $fn$
  select case
    when p_incoming is null
      or p_incoming !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:?[0-9]{2})$' then false
    when p_existing is null
      or p_existing !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:?[0-9]{2})$' then true
    else p_incoming::timestamptz > p_existing::timestamptz
  end
$fn$;

-- 按条推送：逐条比较时间戳，只有更新的才覆盖；返回 { applied, kept }。
create or replace function public.easy_lite_push(p_room_key text, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_item jsonb;
  v_kind text;
  v_id text;
  v_updated text;
  v_deleted boolean;
  v_payload jsonb;
  v_existing text;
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
    select i.updated_at into v_existing
      from public.easy_lite_items i
      where i.room_key = p_room_key and i.kind = v_kind and i.item_id = v_id;
    if not found then
      insert into public.easy_lite_items (room_key, kind, item_id, payload, deleted, updated_at, rev)
      values (p_room_key, v_kind, v_id, v_payload, v_deleted, v_updated, nextval('public.easy_lite_rev_seq'));
      v_applied := v_applied + 1;
    elsif public.easy_lite_is_newer(v_updated, v_existing) then
      update public.easy_lite_items
        set payload = v_payload, deleted = v_deleted, updated_at = v_updated, rev = nextval('public.easy_lite_rev_seq')
        where room_key = p_room_key and kind = v_kind and item_id = v_id;
      v_applied := v_applied + 1;
    else
      v_kept := v_kept + 1;
    end if;
  end loop;
  return jsonb_build_object('applied', v_applied, 'kept', v_kept);
end;
$fn$;

-- 按条拉取：只返回 rev 游标之后的增量，单页上限 1000 行（客户端到上限会继续翻页）。
-- 口令校验与 easy_lite_push 完全一致；报错要用 plpgsql，而 PostgreSQL 不允许 create or replace 改函数语言，所以先删后建。
drop function if exists public.easy_lite_pull(text, bigint);

create or replace function public.easy_lite_pull(p_room_key text, p_rev bigint default 0)
returns table (kind text, item_id text, payload jsonb, deleted boolean, updated_at text, rev bigint)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $fn$
begin
  if p_room_key is null or length(p_room_key) < 8 then
    raise exception 'room_key 无效';
  end if;
  return query
  select i.kind, i.item_id, i.payload, i.deleted, i.updated_at, i.rev
  from public.easy_lite_items i
  where i.room_key = p_room_key and i.rev > coalesce(p_rev, 0)
  order by i.rev
  limit 1000;
end;
$fn$;

-- 表本身不对外开放（不开任何 RLS 策略），只有上面两个 security definer 的 RPC 能读写。
alter table public.easy_lite_items enable row level security;
revoke all on table public.easy_lite_items from anon, authenticated;
revoke all on sequence public.easy_lite_rev_seq from anon, authenticated;
revoke all on function public.easy_lite_is_newer(text, text) from public;
revoke all on function public.easy_lite_push(text, jsonb) from public;
revoke all on function public.easy_lite_pull(text, bigint) from public;
grant execute on function public.easy_lite_is_newer(text, text) to anon, authenticated;
grant execute on function public.easy_lite_push(text, jsonb) to anon, authenticated;
grant execute on function public.easy_lite_pull(text, bigint) to anon, authenticated;
