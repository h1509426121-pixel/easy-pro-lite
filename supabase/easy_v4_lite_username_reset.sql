-- Additive candidate; separate from enrollment. Trusted operator must verify
-- the actual friend in a private channel BEFORE issuing a reset credential.
-- The friend alone sets the new password. No phone/email or admin-readable password.
begin;
create table easy_private.lite_username_resets(
  user_id uuid primary key references easy_private.lite_username_accounts(user_id),
  reset_id uuid not null unique,
  token_hash bytea not null unique,
  state text not null check(state in('issued','claimed','completed')),
  expires_at timestamptz not null,
  claimed_at timestamptz,
  completed_at timestamptz
);
alter table easy_private.lite_username_resets enable row level security;
revoke all on easy_private.lite_username_resets from public,anon,authenticated,service_role;

create function public.easy_v4_username_issue_reset(p_name text,p_retry_incomplete boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  uid uuid; enabled boolean; pending boolean; prior easy_private.lite_username_resets%rowtype;
  token text; rid uuid:=pg_catalog.gen_random_uuid(); expiry timestamptz:=pg_catalog.clock_timestamp()+interval '15 minutes';
begin
  select a.user_id,a.active,a.must_change_password into uid,enabled,pending
  from easy_private.accounts a join easy_private.lite_username_accounts n on n.user_id=a.user_id
  where n.account_name=p_name for update of a;
  if not found or pending then raise exception 'ACCOUNT_NOT_FOUND' using errcode='22023';end if;
  select * into prior from easy_private.lite_username_resets where user_id=uid for update;
  -- A claimed reset has already suspended the account. Never release that
  -- fence merely because the network response was lost. Only an explicitly
  -- reviewed, ended/failed operation may be reissued after a generous grace.
  if not enabled or prior.state='claimed' then
    if not coalesce(p_retry_incomplete,false) or prior.user_id is null
      or not ((prior.state='claimed' and prior.claimed_at<pg_catalog.clock_timestamp()-interval '20 minutes')
        or (prior.state='issued' and prior.expires_at<pg_catalog.clock_timestamp())) then
      raise exception 'RESET_PENDING' using errcode='55000';
    end if;
  end if;
  token:='r4.'||pg_catalog.replace(pg_catalog.gen_random_uuid()::text,'-','')||pg_catalog.replace(pg_catalog.gen_random_uuid()::text,'-','');
  insert into easy_private.lite_username_resets(user_id,reset_id,token_hash,state,expires_at,claimed_at,completed_at)
  values(uid,rid,pg_catalog.sha256(pg_catalog.convert_to(token,'UTF8')),'issued',expiry,null,null)
  on conflict(user_id) do update set reset_id=excluded.reset_id,token_hash=excluded.token_hash,state='issued',expires_at=excluded.expires_at,claimed_at=null,completed_at=null;
  return pg_catalog.jsonb_build_object('account_name',p_name,'token',token,'expires_at',expiry);
end $$;
revoke all on function public.easy_v4_username_issue_reset(text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.easy_v4_username_issue_reset(text,boolean) to service_role;

create function public.easy_v4_username_claim_reset(p_name text,p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid; r easy_private.lite_username_resets%rowtype; hash bytea;
begin
  if p_token is null or p_token !~ '^r4[.][0-9a-f]{64}$' then return null;end if;
  hash:=pg_catalog.sha256(pg_catalog.convert_to(p_token,'UTF8'));
  select r0.user_id into uid from easy_private.lite_username_resets r0 join easy_private.lite_username_accounts n on n.user_id=r0.user_id where r0.token_hash=hash and n.account_name=p_name;
  if not found then return null;end if;
  -- Consistent lock order with issue/finish and existing account/buddy fences.
  perform 1 from easy_private.accounts where user_id=uid and not must_change_password for update;
  if not found then return null;end if;
  select * into r from easy_private.lite_username_resets where user_id=uid and token_hash=hash for update;
  if not found or r.state<>'issued' or r.expires_at<=pg_catalog.clock_timestamp() then return null;end if;
  update easy_private.accounts set active=false where user_id=uid;
  update easy_private.lite_username_resets set state='claimed',claimed_at=pg_catalog.clock_timestamp() where user_id=uid;
  return pg_catalog.jsonb_build_object('user_id',uid,'reset_id',r.reset_id);
end $$;
revoke all on function public.easy_v4_username_claim_reset(text,text) from public,anon,authenticated,service_role;
grant execute on function public.easy_v4_username_claim_reset(text,text) to service_role;

-- Called only after GoTrue Admin confirms password update. Invalidate every
-- session and legacy refresh token for this exact immutable UID before
-- re-enabling the account. Existing caller_ready/current_session verifies
-- active account + live session rows; an old signed JWT cannot bypass either.
create function public.easy_v4_username_finish_reset(p_user_id uuid,p_reset_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare r easy_private.lite_username_resets%rowtype;
begin
  perform 1 from easy_private.accounts where user_id=p_user_id and not active and not must_change_password for update;
  if not found then return false;end if;
  select * into r from easy_private.lite_username_resets where user_id=p_user_id and reset_id=p_reset_id for update;
  if not found or r.state<>'claimed' then return false;end if;
  delete from auth.refresh_tokens where user_id=p_user_id::text;
  delete from auth.sessions where user_id=p_user_id;
  update easy_private.lite_username_resets set state='completed',completed_at=pg_catalog.clock_timestamp() where user_id=p_user_id;
  update easy_private.accounts set active=true where user_id=p_user_id;
  return true;
end $$;
revoke all on function public.easy_v4_username_finish_reset(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.easy_v4_username_finish_reset(uuid,uuid) to service_role;
commit;
