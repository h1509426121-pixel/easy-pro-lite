-- Easy Pro 健身搭子：按数字账号邀请与解除绑定（**staged，未在生产执行**）。
--
-- 已部署的基础（2026-12-08 应用，见 main 的 tests/isolated/sql/account-foundation.sql）：
--   · 关系就是一行授权：easy_private.partner_grants(subject_id, recorder_id)；
--   · 授权只能由「主人发邀请码 → 搭子接受」建立（easy_v2_partner_invite / easy_v2_partner_accept），
--     接受后搭子成为代记人；easy_v2_partner_set(p_partner, true) 一律拒绝（'use partner invite'），
--     它只能撤销「对方帮我代记」这一个方向；
--   · 所以「输入对方数字账号直接邀请」和「一次解除绑定」都需要新的服务端接口。
--
-- 本文件补这两段，不改已部署的表与函数：
--   1. 按账号邀请：主人输入对方的数字账号 → 客户端用**已部署**的 easy-phone-auth Edge Function 把账号
--      解析成对方的登录邮箱（HMAC 映射，密钥不在客户端、也不在数据库）→ easy_v2_partner_link_request(p_email)
--      在服务端按邮箱找到对方，留下一条待确认的请求；对方在自己的账户页确认后，才写入与已部署
--      accept 完全相同的一行授权（邀请人 = subject，被代记的主人；确认人 = recorder，代记人）。
--   2. 解除绑定：easy_v2_partner_unlink(p_partner) 一次删掉两个方向的授权（每个方向本来就是各自的
--      主人有权撤销的），并作废两人之间还没确认的请求。
--
-- 规则（服务端强制，客户端只是提示）：
--   · 一个账户永久对应一个独立用户：没有共享账户、没有重复档案、没有旧共享房间。
--   · 邀请只能由已激活账户发起；对方也必须是已激活账户（未激活 / 停用的账号一律当作不存在）。
--   · 请求里不带任何训练、身体、健康数据；对方确认之前不产生任何授权。
--   · 邮箱只在服务端用来找到对方，不返回给任何人；返回体里只有请求 id、状态与有效期。
--   · 每个账户最多 5 条待确认的请求；请求 7 天后自动失效（不删行，只是不再被列出、不能被确认）。
--   · 防枚举 / 防滥用（2026-12-13 评审补）：返回体**不含对方的显示名**；一个人 24 小时内最多新发起 10 条邀请；
--     对方同一时间最多攒 5 条待确认请求（不能拿邀请刷别人的账户页）。
--     仍然存在、且**不能靠本文件消除**的枚举面：调用方能区分「账号存在」（返回 request_id）与「不存在」
--     （ACCOUNT_NOT_FOUND），因为账号 → 邮箱这一步（已部署的 easy-phone-auth）本身就只对真实账号有结果。
--     要彻底关掉它需要产品层面的取舍（例如不告诉邀请人是否送达），属另一项决定，不在这里偷偷改。
--   · 客户端：frontend/src/lib/easy-partner.js（没部署时探测如实回答「未部署」，继续用邀请码流程）。
--
-- 执行前必须由所有者完成：管理员评审、独立备份、演练库演练、冲突测试、回滚演练。
-- 隔离演练：node scripts/rehearse-staged-sql.mjs（真实 PostgreSQL，不连生产）。
--
-- 回滚（同样需要评审；只删本文件建的对象，已经执行过的解除绑定不会回来——授权行是按主人意愿删的）：
--   drop function if exists public.easy_v2_partner_unlink(uuid);
--   drop function if exists public.easy_v2_partner_link_cancel(uuid);
--   drop function if exists public.easy_v2_partner_link_respond(uuid, boolean);
--   drop function if exists public.easy_v2_partner_link_list();
--   drop function if exists public.easy_v2_partner_link_request(text);
--   drop table if exists easy_private.partner_link_requests;
begin;

do $$
declare missing text;
begin
  select string_agg(c, ', ') into missing
    from unnest(array['subject_id', 'recorder_id']) c
   where not exists (
     select 1 from information_schema.columns
      where table_schema = 'easy_private' and table_name = 'partner_grants' and column_name = c);
  if missing is not null then
    raise exception 'easy_private.partner_grants 缺少列：%。请先核对实际表结构（列名 / 语义）再执行本文件。', missing;
  end if;
  select string_agg(c, ', ') into missing
    from unnest(array['token_hash', 'subject_id']) c
   where not exists (
     select 1 from information_schema.columns
      where table_schema = 'easy_private' and table_name = 'partner_invites' and column_name = c);
  if missing is not null then
    raise exception 'easy_private.partner_invites 缺少列：%。请先核对实际表结构再执行本文件。', missing;
  end if;
  select string_agg(c, ', ') into missing
    from unnest(array['actor_id', 'target_id', 'action']) c
   where not exists (
     select 1 from information_schema.columns
      where table_schema = 'easy_private' and table_name = 'audit' and column_name = c);
  if missing is not null then
    raise exception 'easy_private.audit 缺少列：%。请先核对实际表结构再执行本文件。', missing;
  end if;
  if to_regprocedure('easy_private.caller_ready()') is null or to_regprocedure('easy_private.is_active(uuid)') is null then
    raise exception '缺少 easy_private.caller_ready() / easy_private.is_active(uuid)：请先核对已部署的账户基础再执行本文件。';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'auth' and table_name = 'users' and column_name = 'email') then
    raise exception 'auth.users 没有 email 列：按账号邀请依赖「数字账号 → 登录邮箱」的映射（easy-phone-auth），请先核对再执行本文件。';
  end if;
end $$;

-- 待确认的邀请：邀请人（subject，主人）与被邀请人（recorder，未来的代记人）。确认前不写任何授权。
create table if not exists easy_private.partner_link_requests(
  request_id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references easy_private.accounts(user_id),
  recorder_id uuid not null references easy_private.accounts(user_id),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  responded_at timestamptz,
  check (subject_id <> recorder_id)
);
alter table easy_private.partner_link_requests enable row level security;
revoke all on easy_private.partner_link_requests from public, anon, authenticated, service_role;
create unique index if not exists partner_link_requests_pending
  on easy_private.partner_link_requests(subject_id, recorder_id) where status = 'pending';

-- 主人按对方账号发起邀请。同一对账户重复发起返回同一条请求（幂等）；已经是搭子则拒绝。
create or replace function public.easy_v2_partner_link_request(p_email text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid := auth.uid(); target uuid; rid uuid; exp timestamptz; pending int; recent int; incoming int;
begin
  if u is null or not coalesce(easy_private.caller_ready(), false) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  if p_email is null or length(btrim(p_email)) not between 3 and 254 or position('@' in btrim(p_email)) < 2 then
    raise exception 'INVALID_EMAIL' using errcode='22023';
  end if;
  select a.user_id into target
    from auth.users au
    join easy_private.accounts a on a.user_id = au.id
   where lower(au.email) = lower(btrim(p_email))
     and a.active and not a.must_change_password
   limit 1;
  if target is null then
    raise exception 'ACCOUNT_NOT_FOUND' using errcode='22023';
  end if;
  if target = u then
    raise exception 'INVALID_TARGET' using errcode='22023';
  end if;
  -- 按 user_id 的固定顺序锁住两个账户：同一对账户的并发请求串行化，也和停用 / 接受互斥。
  perform 1 from easy_private.accounts where user_id in (u, target) order by user_id for update;
  if not coalesce(easy_private.caller_ready(), false) or not easy_private.is_active(target) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  if exists (select 1 from easy_private.partner_grants g
              where (g.subject_id = u and g.recorder_id = target)
                 or (g.subject_id = target and g.recorder_id = u)) then
    raise exception 'ALREADY_LINKED' using errcode='22023';
  end if;
  -- 过期的请求不再占着「待确认」的位置。
  update easy_private.partner_link_requests
     set status = 'cancelled', responded_at = now()
   where status = 'pending' and expires_at <= now()
     and ((subject_id = u and recorder_id = target) or (subject_id = target and recorder_id = u));
  select r.request_id, r.expires_at into rid, exp
    from easy_private.partner_link_requests r
   where r.subject_id = u and r.recorder_id = target and r.status = 'pending' and r.expires_at > now()
   limit 1;
  if rid is not null then
    -- 不返回对方的显示名：按账号邀请是一个「试探某个账号存不存在」的入口，
    -- 名字是最值钱的那部分（详见文件头的「防枚举」说明）。
    return jsonb_build_object('owner_id', u, 'request_id', rid, 'status', 'pending',
                              'expires_at', exp, 'reused', true);
  end if;
  select count(*) into pending
    from easy_private.partner_link_requests r
   where r.subject_id = u and r.status = 'pending' and r.expires_at > now();
  if pending >= 5 then
    raise exception 'TOO_MANY_REQUESTS' using errcode='22023';
  end if;
  -- 防滥用：一个人 24 小时内最多新发起 10 条邀请（撤回 / 被拒的也算，按创建时间计），
  -- 免得拿它把账号一个一个试过去。
  select count(*) into recent
    from easy_private.partner_link_requests r
   where r.subject_id = u and r.created_at > now() - interval '24 hours';
  if recent >= 10 then
    raise exception 'TOO_MANY_REQUESTS' using errcode='22023';
  end if;
  -- 对方同一时间最多攒 5 条待确认请求：不能拿邀请去刷别人的账户页。
  select count(*) into incoming
    from easy_private.partner_link_requests r
   where r.recorder_id = target and r.status = 'pending' and r.expires_at > now();
  if incoming >= 5 then
    raise exception 'TOO_MANY_REQUESTS' using errcode='22023';
  end if;
  insert into easy_private.partner_link_requests(subject_id, recorder_id) values (u, target)
    returning request_id, expires_at into rid, exp;
  return jsonb_build_object('owner_id', u, 'request_id', rid, 'status', 'pending',
                            'expires_at', exp, 'reused', false);
end $$;
revoke all on function public.easy_v2_partner_link_request(text) from public, anon, authenticated, service_role;
grant execute on function public.easy_v2_partner_link_request(text) to authenticated;

-- 双方各自看到的待确认请求：收到的（要自己确认）与发出的（等对方确认）。
create or replace function public.easy_v2_partner_link_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid := auth.uid(); out jsonb;
begin
  if u is null or not coalesce(easy_private.caller_ready(), false) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'request_id', r.request_id,
           'direction', case when r.recorder_id = u then 'incoming' else 'outgoing' end,
           'other_id', a.user_id,
           'other_name', a.display_name,
           'created_at', r.created_at,
           'expires_at', r.expires_at
         ) order by r.created_at), '[]'::jsonb)
    into out
    from easy_private.partner_link_requests r
    join easy_private.accounts a
      on a.user_id = case when r.recorder_id = u then r.subject_id else r.recorder_id end
   where r.status = 'pending' and r.expires_at > now()
     and (r.subject_id = u or r.recorder_id = u)
     and a.active and not a.must_change_password;
  return jsonb_build_object('owner_id', u, 'requests', out);
end $$;
revoke all on function public.easy_v2_partner_link_list() from public, anon, authenticated, service_role;
grant execute on function public.easy_v2_partner_link_list() to authenticated;

-- 被邀请人确认或拒绝。确认后写入与已部署 accept 相同的一行授权（邀请人 = subject，确认人 = recorder）。
create or replace function public.easy_v2_partner_link_respond(p_request uuid, p_accept boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid := auth.uid(); subject uuid; rid uuid; state text;
begin
  if u is null or not coalesce(easy_private.caller_ready(), false) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  if p_request is null or p_accept is null then
    raise exception 'INVALID_REQUEST' using errcode='22023';
  end if;
  select r.subject_id into subject
    from easy_private.partner_link_requests r
   where r.request_id = p_request and r.recorder_id = u and r.status = 'pending' and r.expires_at > now();
  if subject is null then
    raise exception 'INVALID_REQUEST' using errcode='22023';
  end if;
  perform 1 from easy_private.accounts where user_id in (u, subject) order by user_id for update;
  if not coalesce(easy_private.caller_ready(), false) or not easy_private.is_active(subject) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  state := case when p_accept then 'accepted' else 'declined' end;
  update easy_private.partner_link_requests
     set status = state, responded_at = now()
   where request_id = p_request and recorder_id = u and status = 'pending' and expires_at > now()
   returning request_id into rid;
  if rid is null then
    raise exception 'INVALID_REQUEST' using errcode='22023';
  end if;
  -- 两人之间其它还没确认的请求一并作废（不管方向）：关系已经定了。
  update easy_private.partner_link_requests
     set status = 'cancelled', responded_at = now()
   where status = 'pending' and request_id <> rid
     and ((subject_id = subject and recorder_id = u) or (subject_id = u and recorder_id = subject));
  if p_accept then
    insert into easy_private.partner_grants(subject_id, recorder_id) values (subject, u) on conflict do nothing;
    insert into easy_private.audit(actor_id, target_id, action) values (u, subject, 'partner_accept');
  end if;
  return jsonb_build_object('owner_id', u, 'request_id', rid, 'status', state);
end $$;
revoke all on function public.easy_v2_partner_link_respond(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.easy_v2_partner_link_respond(uuid, boolean) to authenticated;

-- 邀请人撤回自己发出的请求。
create or replace function public.easy_v2_partner_link_cancel(p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid := auth.uid(); rid uuid;
begin
  if u is null or not coalesce(easy_private.caller_ready(), false) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  if p_request is null then
    raise exception 'INVALID_REQUEST' using errcode='22023';
  end if;
  perform 1 from easy_private.accounts where user_id = u for update;
  if not coalesce(easy_private.caller_ready(), false) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  update easy_private.partner_link_requests
     set status = 'cancelled', responded_at = now()
   where request_id = p_request and subject_id = u and status = 'pending' and expires_at > now()
   returning request_id into rid;
  if rid is null then
    raise exception 'INVALID_REQUEST' using errcode='22023';
  end if;
  return jsonb_build_object('owner_id', u, 'request_id', rid, 'status', 'cancelled');
end $$;
revoke all on function public.easy_v2_partner_link_cancel(uuid) from public, anon, authenticated, service_role;
grant execute on function public.easy_v2_partner_link_cancel(uuid) to authenticated;

-- 解除绑定：一次删掉两个方向的授权（对方帮我代记、我帮对方代记），作废两人之间的待确认请求，
-- 并清掉我自己还没被用掉的邀请码（与已部署的撤销一致，避免解除后又被旧邀请码接回来）。
create or replace function public.easy_v2_partner_unlink(p_partner uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid := auth.uid(); removed int;
begin
  if u is null or not coalesce(easy_private.caller_ready(), false) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  if p_partner is null or p_partner = u then
    raise exception 'INVALID_PARTNER' using errcode='22023';
  end if;
  perform 1 from easy_private.accounts where user_id in (u, p_partner) order by user_id for update;
  if not coalesce(easy_private.caller_ready(), false) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  delete from easy_private.partner_grants
   where (subject_id = u and recorder_id = p_partner) or (subject_id = p_partner and recorder_id = u);
  get diagnostics removed = row_count;
  update easy_private.partner_link_requests
     set status = 'cancelled', responded_at = now()
   where status = 'pending'
     and ((subject_id = u and recorder_id = p_partner) or (subject_id = p_partner and recorder_id = u));
  delete from easy_private.partner_invites where subject_id = u;
  if removed > 0 then
    insert into easy_private.audit(actor_id, target_id, action) values (u, p_partner, 'partner_revoke');
  end if;
  return jsonb_build_object('owner_id', u, 'partner_id', p_partner, 'revoked', removed);
end $$;
revoke all on function public.easy_v2_partner_unlink(uuid) from public, anon, authenticated, service_role;
grant execute on function public.easy_v2_partner_unlink(uuid) to authenticated;

commit;
