// Synthetic BOOT SQL fixture extracted from the existing V2 repository rehearsal.
// References A/B/C, EMAIL and SID are substituted by tests; never production.
const BOOT = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create table auth.users(id uuid primary key, email text);
create table auth.sessions(id uuid primary key, user_id uuid not null references auth.users(id), not_after timestamptz);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
grant usage on schema auth to anon, authenticated, service_role;

create schema easy_private;
revoke all on schema easy_private from public, anon, authenticated;
create table easy_private.accounts (
  user_id uuid primary key references auth.users(id),
  display_name text not null check (char_length(trim(display_name)) between 1 and 40),
  legacy_profile_id text unique,
  role text not null default 'member' check(role in ('owner','member')),
  active boolean not null default true,
  must_change_password boolean not null default true,
  activation_expires_at timestamptz,
  constraint pending_activation_requires_expiry check (not must_change_password or activation_expires_at is not null),
  created_at timestamptz not null default now()
);
create table easy_private.partner_grants (
  subject_id uuid not null references easy_private.accounts(user_id),
  recorder_id uuid not null references easy_private.accounts(user_id),
  created_at timestamptz not null default now(),
  primary key(subject_id,recorder_id),
  check(subject_id<>recorder_id)
);
create table easy_private.partner_invites (
  token_hash bytea primary key,
  subject_id uuid not null references easy_private.accounts(user_id),
  expires_at timestamptz not null
);
create table easy_private.audit (
  id bigint generated always as identity primary key,
  actor_id uuid not null references easy_private.accounts(user_id),
  target_id uuid not null references easy_private.accounts(user_id),
  action text not null check(action in ('partner_grant','partner_accept','partner_revoke','suspend','restore')),
  happened_at timestamptz not null default now()
);
alter table easy_private.accounts enable row level security;
alter table easy_private.partner_grants enable row level security;
alter table easy_private.partner_invites enable row level security;
alter table easy_private.audit enable row level security;
revoke all on all tables in schema easy_private from public, anon, authenticated, service_role;
create function easy_private.is_active(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from easy_private.accounts a where a.user_id=p_user and a.active and not a.must_change_password)
$$;
create function easy_private.current_session() returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from auth.sessions s
    where s.user_id=auth.uid() and s.id::text=auth.jwt()->>'session_id'
      and (s.not_after is null or s.not_after>now()))
$$;
create function easy_private.caller_ready() returns boolean
language sql stable security definer set search_path='' as $$
  select easy_private.current_session() and easy_private.is_active(auth.uid())
$$;
create function easy_private.can_record(p_subject uuid, p_recorder uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select easy_private.is_active(p_subject) and easy_private.is_active(p_recorder)
    and (p_subject=p_recorder or exists(select 1 from easy_private.partner_grants g
    where g.subject_id=p_subject and g.recorder_id=p_recorder))
$$;
revoke all on all functions in schema easy_private from public, anon, authenticated;

-- 已部署的搭子接口（照 2026-12-08 应用的版本）：关系就是一行授权，授权只能由邀请码 + 接受建立。
create function public.easy_v2_partners() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not easy_private.caller_ready() then raise exception 'not authorized' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('user_id',a.user_id,'name',a.display_name,
    'can_record_for',exists(select 1 from easy_private.partner_grants g where g.subject_id=a.user_id and g.recorder_id=auth.uid()),
    'can_record_for_me',exists(select 1 from easy_private.partner_grants g where g.recorder_id=a.user_id and g.subject_id=auth.uid())) order by a.display_name), '[]'::jsonb)
    from easy_private.accounts a where a.active and not a.must_change_password and a.user_id<>auth.uid()
    and exists(select 1 from easy_private.partner_grants g where
      (g.subject_id=a.user_id and g.recorder_id=auth.uid()) or
      (g.recorder_id=a.user_id and g.subject_id=auth.uid())));
end
$$;
create function public.easy_v2_partner_set(p_partner uuid, p_allow boolean) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if not easy_private.caller_ready() or p_partner is null or actor=p_partner or p_allow is null then
    raise exception 'not authorized' using errcode='42501';
  end if;
  if p_allow then raise exception 'use partner invite' using errcode='42501'; end if;
  perform 1 from easy_private.accounts where user_id=actor for update;
  if not easy_private.caller_ready() then raise exception 'not authorized' using errcode='42501'; end if;
  delete from easy_private.partner_invites where subject_id=actor;
  delete from easy_private.partner_grants where subject_id=actor and recorder_id=p_partner;
  if not found then return; end if;
  insert into easy_private.audit(actor_id,target_id,action) values(actor,p_partner,'partner_revoke');
end
$$;
create function public.easy_v2_partner_invite() returns text
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
  token text:=gen_random_uuid()::text||gen_random_uuid()::text;
begin
  if not easy_private.caller_ready() then raise exception 'not authorized' using errcode='42501'; end if;
  perform 1 from easy_private.accounts where user_id=actor for update;
  if not easy_private.caller_ready() then raise exception 'not authorized' using errcode='42501'; end if;
  delete from easy_private.partner_invites where subject_id=actor;
  insert into easy_private.partner_invites values(sha256(convert_to(token,'UTF8')),actor,now()+interval '10 minutes');
  return token;
end
$$;
create function public.easy_v2_partner_accept(p_token text) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
  subject uuid;
begin
  if not easy_private.caller_ready() or p_token is null or length(p_token)<>72 then
    raise exception 'invalid invitation' using errcode='42501';
  end if;
  select subject_id into subject from easy_private.partner_invites
    where token_hash=sha256(convert_to(p_token,'UTF8')) and expires_at>now() and subject_id<>actor;
  if subject is null then raise exception 'invalid invitation' using errcode='42501'; end if;
  perform 1 from easy_private.accounts where user_id in (actor,subject) order by user_id for update;
  if not easy_private.caller_ready() or not easy_private.is_active(subject) then
    raise exception 'invalid invitation' using errcode='42501';
  end if;
  delete from easy_private.partner_invites
    where token_hash=sha256(convert_to(p_token,'UTF8')) and expires_at>now() and subject_id=subject;
  if not found then raise exception 'invalid invitation' using errcode='42501'; end if;
  insert into easy_private.partner_grants(subject_id,recorder_id) values(subject,actor) on conflict do nothing;
  insert into easy_private.audit(actor_id,target_id,action) values(actor,subject,'partner_accept');
end
$$;
create function public.easy_v2_partner_cancel() returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if not easy_private.caller_ready() then raise exception 'not authorized' using errcode='42501'; end if;
  perform 1 from easy_private.accounts where user_id=actor for update;
  if not easy_private.caller_ready() then raise exception 'not authorized' using errcode='42501'; end if;
  delete from easy_private.partner_invites where subject_id=actor;
end
$$;
revoke all on function public.easy_v2_partners(),public.easy_v2_partner_set(uuid,boolean),
  public.easy_v2_partner_invite(),public.easy_v2_partner_accept(text),public.easy_v2_partner_cancel() from public, anon;
grant execute on function public.easy_v2_partners(),public.easy_v2_partner_set(uuid,boolean),
  public.easy_v2_partner_invite(),public.easy_v2_partner_accept(text),public.easy_v2_partner_cancel() to authenticated;

-- 旧客户端路径的替身：这两份契约都不许碰它。
create table easy_private.account_items(
  owner_id uuid not null references easy_private.accounts(user_id),
  item_id text not null,
  payload jsonb not null,
  primary key(owner_id, item_id)
);
revoke all on easy_private.account_items from public, anon, authenticated, service_role;
create or replace function public.easy_v2_pull(p_since bigint, p_limit integer) returns jsonb
language sql security definer set search_path='' as $$ select coalesce(jsonb_agg(payload), '[]'::jsonb) from easy_private.account_items $$;
create or replace function public.easy_v2_push(p_ops jsonb) returns jsonb
language sql security definer set search_path='' as $$ select jsonb_build_object('ok', true) $$;
revoke all on function public.easy_v2_pull(bigint, integer) from public, anon, authenticated, service_role;
grant execute on function public.easy_v2_pull(bigint, integer) to authenticated;
revoke all on function public.easy_v2_push(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.easy_v2_push(jsonb) to authenticated;

-- 只存在于演练库的接口：用来证明「owner_id 必须是调用者本人」的守卫对本人数据接口仍然生效。
create or replace function public.rehearsal_other_owner() returns jsonb
language sql security definer set search_path='' as $$ select jsonb_build_object('owner_id', '${B}') $$;
revoke all on function public.rehearsal_other_owner() from public, anon, authenticated, service_role;
grant execute on function public.rehearsal_other_owner() to authenticated;

insert into auth.users(id, email) values ('${A}','${EMAIL[A]}'),('${B}','${EMAIL[B]}'),('${C}','${EMAIL[C]}');
insert into auth.sessions(id,user_id) values ('${SID[A]}','${A}'),('${SID[B]}','${B}'),('${SID[C]}','${C}');
insert into easy_private.accounts(user_id, display_name, must_change_password) values
  ('${A}','甲',false),('${B}','乙',false),('${C}','路人',false);
insert into easy_private.partner_grants(subject_id, recorder_id) values ('${A}','${B}');
insert into easy_private.account_items(owner_id,item_id,payload) values
  ('${A}','i1','{"w":80}'),('${A}','i2','{"w":85}');
`
