-- Additive candidate for normalized usernames on the existing GoTrue/V2 identity.
-- DEPLOY ONLY after isolated verification and explicit release gate.
begin;
create table easy_private.lite_username_accounts(
  user_id uuid primary key references easy_private.accounts(user_id),
  account_name text not null unique check (char_length(account_name) between 2 and 20),
  created_at timestamptz not null default pg_catalog.clock_timestamp()
);
alter table easy_private.lite_username_accounts enable row level security;
revoke all on easy_private.lite_username_accounts from public,anon,authenticated,service_role;

-- A public password-free enrollment gate is intentionally NOT present. The
-- only registration Edge handler is password-backed and is server-rate-limited.
create table easy_private.lite_username_registration_limit(
  hour_start timestamptz primary key,
  attempts integer not null check(attempts between 1 and 30)
);
alter table easy_private.lite_username_registration_limit enable row level security;
revoke all on easy_private.lite_username_registration_limit from public,anon,authenticated,service_role;
create function public.easy_v4_username_allow_registration() returns boolean
language plpgsql security definer set search_path='' as $$
declare h timestamptz:=pg_catalog.date_trunc('hour',pg_catalog.clock_timestamp());
declare n integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(93412718);
  delete from easy_private.lite_username_registration_limit where hour_start<h-interval '2 days';
  if (select coalesce(sum(attempts),0) from easy_private.lite_username_registration_limit where hour_start>=h-interval '23 hours')>=120 then return false; end if;
  insert into easy_private.lite_username_registration_limit as l(hour_start,attempts) values(h,1)
  on conflict(hour_start) do update set attempts=l.attempts+1 where l.attempts<30
  returning attempts into n;
  return n is not null;
end $$;
revoke all on function public.easy_v4_username_allow_registration() from public,anon,authenticated,service_role;
grant execute on function public.easy_v4_username_allow_registration() to service_role;

-- No caller-supplied roles, legacy ID or owner flags: derive only from
-- the service-created immutable app_metadata marker on the exact Auth user.
-- The JS edge canonicalizes username with NFKC + allowed-script checks first.
create function public.easy_v4_username_signup_finalize(p_user_id uuid,p_email text,p_name text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u auth.users%rowtype; existing text;
begin
  if p_user_id is null or p_name is null or char_length(p_name) not between 2 and 20
    or p_name<>pg_catalog.lower(p_name) or p_name<>normalize(p_name,NFKC)
    or p_name ~ '[[:space:][:cntrl:]@]' or p_name !~ '[^0-9_-]'
    or p_email is null or p_email !~ '^[0-9a-f]{64}@username[.]easypro[.]local$'
  then raise exception 'INVALID_INPUT' using errcode='22023'; end if;
  select * into u from auth.users where id=p_user_id and email=p_email for update;
  if not found or coalesce(u.raw_app_meta_data->>'easy_username_v4','')<>p_name
    or u.email_confirmed_at is null or coalesce(u.is_anonymous,false)
  then raise exception 'ACCOUNT_REQUIRED' using errcode='42501'; end if;
  select account_name into existing from easy_private.lite_username_accounts where user_id=u.id;
  if found then
    if existing<>p_name then raise exception 'ACCOUNT_REQUIRED' using errcode='42501'; end if;
    return pg_catalog.jsonb_build_object('user_id',u.id,'created',false);
  end if;
  -- Do not adopt any prior account row, even if the visible nickname matches.
  if exists(select 1 from easy_private.accounts where user_id=u.id) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  insert into easy_private.accounts(user_id,display_name,role,active,must_change_password,activation_expires_at)
    values(u.id,p_name,'member',true,false,null);
  insert into easy_private.lite_username_accounts(user_id,account_name) values(u.id,p_name);
  insert into easy_private.account_items(owner_id,kind,item_id,payload,deleted,seq,updated_at)
    values(u.id,'profile',u.id::text,pg_catalog.jsonb_build_object('id',u.id::text,'name',p_name,'planTemplate',''),false,1,pg_catalog.clock_timestamp());
  return pg_catalog.jsonb_build_object('user_id',u.id,'created',true);
end $$;
revoke all on function public.easy_v4_username_signup_finalize(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.easy_v4_username_signup_finalize(uuid,text,text) to service_role;

-- Preserve exact pre-existing legacy response. Named accounts add ONLY their
-- server-owned immutable login label; UUID remains the permission boundary.
create or replace function public.easy_v2_me() returns jsonb
language sql stable security definer set search_path='' as $$
  select pg_catalog.jsonb_build_object('user_id',a.user_id,'name',a.display_name,'role',a.role,
    'legacy_profile_id',a.legacy_profile_id,'must_change_password',a.must_change_password,
    'activation_expired',a.must_change_password and a.activation_expires_at<=now())
    || case when n.account_name is null then '{}'::jsonb else pg_catalog.jsonb_build_object('account_name',n.account_name) end
  from easy_private.accounts a left join easy_private.lite_username_accounts n on n.user_id=a.user_id
  where a.user_id=auth.uid() and a.active and easy_private.current_session()
$$;
-- CREATE OR REPLACE retains the existing function ACL intentionally.
commit;
