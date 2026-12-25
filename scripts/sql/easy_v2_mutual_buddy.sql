-- STAGED ONLY: mutual 训练搭子 for the existing Easy Pro V2 account system.
-- Explicit requester + explicit recipient agreement => two independent
-- existing partner_grants rows, atomically. Do not bootstrap by nickname.
-- All new request state is isolated; do not change old RPCs or their grants.
begin;

do $$
begin
  if pg_catalog.to_regclass('easy_private.accounts') is null
    or pg_catalog.to_regclass('easy_private.partner_grants') is null
    or pg_catalog.to_regclass('easy_private.audit') is null
    or pg_catalog.to_regprocedure('easy_private.caller_ready()') is null
    or pg_catalog.to_regprocedure('easy_private.is_active(uuid)') is null
    or pg_catalog.to_regprocedure('easy_private.can_record(uuid,uuid)') is null then
    raise exception 'V2_AUTH_FOUNDATION_REQUIRED';
  end if;
end $$;

-- Separate schema: granting access to our invoker-wrapper dependencies must
-- not grant USAGE on the old easy_private schema.
create schema easy_mutual_private;
create table easy_mutual_private.requests (
  request_id uuid primary key default pg_catalog.gen_random_uuid(),
  requester_id uuid not null references easy_private.accounts(user_id) on delete cascade,
  recipient_id uuid not null references easy_private.accounts(user_id) on delete cascade,
  status text not null default 'pending' check(status in ('pending','accepted','declined','cancelled','revoked')),
  grant_baseline integer not null check(grant_baseline between 0 and 3),
  audit_baseline bigint not null check(audit_baseline>=0),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  expires_at timestamptz not null default (pg_catalog.clock_timestamp()+interval '7 days'),
  responded_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  check(requester_id<>recipient_id)
);
create unique index easy_mutual_pending_pair on easy_mutual_private.requests(
  least(requester_id,recipient_id),greatest(requester_id,recipient_id)) where status='pending';
create index easy_mutual_requests_sender on easy_mutual_private.requests(requester_id,created_at);
create index easy_mutual_requests_recipient on easy_mutual_private.requests(recipient_id,created_at);
create table easy_mutual_private.attempt_limits (
  -- actor() verifies the active account before this write. Deliberately no
  -- FK: reciprocal first requests must not take an account KEY SHARE lock
  -- in caller order before lock_pair() acquires its canonical account locks.
  actor_id uuid primary key,
  window_start timestamptz not null,
  attempts integer not null check(attempts between 1 and 21)
);
alter table easy_mutual_private.requests enable row level security;
alter table easy_mutual_private.attempt_limits enable row level security;

create function easy_mutual_private.actor() returns uuid
language plpgsql stable security invoker set search_path='' as $$
declare u uuid:=auth.uid();
begin
  if u is null or not coalesce(easy_private.caller_ready(),false) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  return u;
end $$;

-- Exactly the old V2 canonical account-lock order. Existing record_push,
-- invite accept, suspend/revoke/unlink also lock at least the affected owner.
create function easy_mutual_private.lock_pair(a uuid,b uuid) returns void
language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from easy_private.accounts where user_id in(a,b) order by user_id for update;
end $$;

create function easy_mutual_private.grant_mask(a uuid,b uuid) returns integer
language sql stable security invoker set search_path='' as $$
select (case when exists(select 1 from easy_private.partner_grants g where g.subject_id=a and g.recorder_id=b) then 1 else 0 end)
     + (case when exists(select 1 from easy_private.partner_grants g where g.subject_id=b and g.recorder_id=a) then 2 else 0 end)
$$;

-- A legacy grant/revoke or account suspend/restore during a pending request
-- invalidates consent even when the visible pair-grant mask later returns
-- to its original value.
create function easy_mutual_private.audit_version(a uuid,b uuid) returns bigint
language sql stable security invoker set search_path='' as $$
select coalesce(max(x.id),0) from easy_private.audit x
 where ((x.actor_id=a and x.target_id=b) or (x.actor_id=b and x.target_id=a))
    or (x.action in ('suspend','restore') and x.target_id in(a,b))
$$;

create function easy_mutual_private.rate_ok(u uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
declare n integer; t timestamptz:=pg_catalog.clock_timestamp();
begin
  insert into easy_mutual_private.attempt_limits(actor_id,window_start,attempts) values(u,t,1)
   on conflict(actor_id) do update
    set window_start=case when easy_mutual_private.attempt_limits.window_start<=t-interval '1 hour' then t else easy_mutual_private.attempt_limits.window_start end,
        attempts=case when easy_mutual_private.attempt_limits.window_start<=t-interval '1 hour' then 1 else least(easy_mutual_private.attempt_limits.attempts+1,21) end
   returning attempts into n;
  return n<=20;
end $$;

create function easy_mutual_private.request_result(u uuid,s text) returns jsonb
language sql immutable security invoker set search_path='' as $$
 select pg_catalog.jsonb_build_object('owner_id',u,'request_id',null,'status',s,'direction',null,'expires_at',null,'reused',false)
$$;

create function easy_mutual_private.start_request(u uuid,target uuid,existing_only boolean) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  r easy_mutual_private.requests%rowtype; mask integer; av bigint; t timestamptz:=pg_catalog.clock_timestamp();
begin
  if target is null or target=u then return easy_mutual_private.request_result(u,'not_found'); end if;
  perform easy_mutual_private.lock_pair(u,target);
  if not coalesce(easy_private.caller_ready(),false) then raise exception 'ACCOUNT_REQUIRED' using errcode='42501'; end if;
  if not coalesce(easy_private.is_active(target),false) then return easy_mutual_private.request_result(u,'not_found'); end if;
  mask:=easy_mutual_private.grant_mask(u,target);
  if existing_only and mask=0 then return easy_mutual_private.request_result(u,'not_found'); end if;
  if mask=3 then return easy_mutual_private.request_result(u,'already_mutual'); end if;

  -- Expire / invalidate only this exact pending pair. A duplicate request
  -- from either direction is NOT acceptance; recipient must explicitly say yes.
  update easy_mutual_private.requests x set status='cancelled',responded_at=t
   where x.status='pending' and ((x.requester_id=u and x.recipient_id=target) or (x.requester_id=target and x.recipient_id=u))
     and (x.expires_at<=t or x.grant_baseline<>easy_mutual_private.grant_mask(x.requester_id,x.recipient_id)
          or x.audit_baseline<>easy_mutual_private.audit_version(x.requester_id,x.recipient_id));
  select x.* into r from easy_mutual_private.requests x
   where x.status='pending' and ((x.requester_id=u and x.recipient_id=target) or (x.requester_id=target and x.recipient_id=u));
  if found then
    return pg_catalog.jsonb_build_object('owner_id',u,'request_id',r.request_id,'status','pending',
      'direction',case when r.requester_id=u then 'outgoing' else 'incoming' end,'expires_at',r.expires_at,'reused',true);
  end if;
  -- Bound outstanding requests and new invitations without leaking target data.
  if (select count(*) from easy_mutual_private.requests x where x.requester_id=u and x.status='pending' and x.expires_at>t)>=5
   or (select count(*) from easy_mutual_private.requests x where x.recipient_id=target and x.status='pending' and x.expires_at>t)>=5
   or (select count(*) from easy_mutual_private.requests x where x.requester_id=u and x.created_at>t-interval '1 day')>=10 then
      return easy_mutual_private.request_result(u,'rate_limited');
  end if;
  av:=easy_mutual_private.audit_version(u,target);
  insert into easy_mutual_private.requests(requester_id,recipient_id,grant_baseline,audit_baseline)
    values(u,target,mask,av) returning * into r;
  return pg_catalog.jsonb_build_object('owner_id',u,'request_id',r.request_id,'status','pending','direction','outgoing','expires_at',r.expires_at,'reused',false);
end $$;

-- p_email is the exact result of the already-deployed authenticated account
-- resolver. Never search by display_name, expose email, or enumerate users.
create function easy_mutual_private.request_email(p_email text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_mutual_private.actor(); target uuid; n integer;
begin
  if not easy_mutual_private.rate_ok(u) then return easy_mutual_private.request_result(u,'rate_limited'); end if;
  if p_email is null or pg_catalog.length(pg_catalog.btrim(p_email)) not between 3 and 254
    or pg_catalog.strpos(pg_catalog.btrim(p_email),'@')<2 or p_email~'[[:cntrl:]]' then
    return easy_mutual_private.request_result(u,'not_found');
  end if;
  select count(*)::integer,min(a.user_id::text)::uuid into n,target
    from auth.users x join easy_private.accounts a on a.user_id=x.id
   where pg_catalog.lower(x.email)=pg_catalog.lower(pg_catalog.btrim(p_email)) and a.active and not a.must_change_password;
  if n<>1 then return easy_mutual_private.request_result(u,'not_found'); end if;
  return easy_mutual_private.start_request(u,target,false);
end $$;

-- Existing one-way partner: no need to retype account number. Does not turn a
-- guessed UUID into a directory or a permission grant.
create function easy_mutual_private.request_existing(p_partner uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_mutual_private.actor();
begin
  if not easy_mutual_private.rate_ok(u) then return easy_mutual_private.request_result(u,'rate_limited'); end if;
  return easy_mutual_private.start_request(u,p_partner,true);
end $$;

create function easy_mutual_private.list_requests() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=easy_mutual_private.actor(); result jsonb;
begin
  -- Incoming requester voluntarily revealed their identity by the act of
  -- requesting. Outgoing pending does not reveal a non-consenting target.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'request_id',r.request_id,
    'direction',case when r.recipient_id=u then 'incoming' else 'outgoing' end,
    'other_id',case when r.recipient_id=u then a.user_id else null end,
    'other_name',case when r.recipient_id=u then a.display_name else '' end,
    'created_at',r.created_at,'expires_at',r.expires_at) order by r.created_at,r.request_id),'[]'::jsonb) into result
    from easy_mutual_private.requests r join easy_private.accounts a on a.user_id=case when r.recipient_id=u then r.requester_id else r.recipient_id end
   where r.status='pending' and r.expires_at>now() and (r.requester_id=u or r.recipient_id=u)
     and a.active and not a.must_change_password;
  return pg_catalog.jsonb_build_object('owner_id',u,'requests',result);
end $$;

create function easy_mutual_private.respond(p_request uuid,p_accept boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_mutual_private.actor(); r easy_mutual_private.requests%rowtype; target uuid; t timestamptz; result text;
begin
  if p_accept is null then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  select x.requester_id into target from easy_mutual_private.requests x where x.request_id=p_request and x.recipient_id=u;
  if not found then raise exception 'INVALID_REQUEST' using errcode='42501'; end if;
  perform easy_mutual_private.lock_pair(u,target);
  if not coalesce(easy_private.caller_ready(),false) or not coalesce(easy_private.is_active(target),false) then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  select x.* into strict r from easy_mutual_private.requests x where x.request_id=p_request and x.recipient_id=u for update;
  t:=pg_catalog.clock_timestamp();
  if r.status<>'pending' then
    -- Idempotent receipt only. A previously accepted request is never a
    -- write pathway again, especially after the old directional revoke.
    result:=case when r.status='accepted' and easy_mutual_private.grant_mask(r.requester_id,r.recipient_id)<>3 then 'stale' else r.status end;
  elsif r.expires_at<=t then
    update easy_mutual_private.requests set status='cancelled',responded_at=t where request_id=p_request;
    result:='stale';
  elsif not p_accept then
    update easy_mutual_private.requests set status='declined',responded_at=t where request_id=p_request;
    result:='declined';
  elsif r.grant_baseline<>easy_mutual_private.grant_mask(r.requester_id,r.recipient_id)
    or r.audit_baseline<>easy_mutual_private.audit_version(r.requester_id,r.recipient_id) then
    update easy_mutual_private.requests set status='cancelled',responded_at=t where request_id=p_request;
    result:='stale';
  else
    -- Both directions created inside the same transaction. Sender consent
    -- is the immutable request; actual accepting actor is recorded in audit.
    insert into easy_private.partner_grants(subject_id,recorder_id)
      values(r.requester_id,u),(u,r.requester_id) on conflict do nothing;
    update easy_mutual_private.requests set status='accepted',responded_at=t where request_id=p_request;
    insert into easy_private.audit(actor_id,target_id,action) values(u,r.requester_id,'partner_accept');
    result:='accepted';
  end if;
  return pg_catalog.jsonb_build_object('owner_id',u,'request_id',p_request,'status',result);
end $$;

create function easy_mutual_private.cancel(p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_mutual_private.actor(); target uuid; r easy_mutual_private.requests%rowtype;
begin
  select x.recipient_id into target from easy_mutual_private.requests x where x.request_id=p_request and x.requester_id=u;
  if not found then raise exception 'INVALID_REQUEST' using errcode='42501'; end if;
  perform easy_mutual_private.lock_pair(u,target);
  if not coalesce(easy_private.caller_ready(),false) then raise exception 'ACCOUNT_REQUIRED' using errcode='42501'; end if;
  select x.* into strict r from easy_mutual_private.requests x where x.request_id=p_request and x.requester_id=u for update;
  if r.status not in ('pending','cancelled') then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  if r.status='pending' then update easy_mutual_private.requests set status='cancelled',responded_at=pg_catalog.clock_timestamp() where request_id=p_request; end if;
  return pg_catalog.jsonb_build_object('owner_id',u,'request_id',p_request,'status','cancelled');
end $$;

create function easy_mutual_private.unlink(p_partner uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_mutual_private.actor(); n integer; cancelled integer; old_cancelled integer:=0; t timestamptz;
begin
  if p_partner is null or p_partner=u then raise exception 'INVALID_PARTNER' using errcode='22023'; end if;
  perform easy_mutual_private.lock_pair(u,p_partner);
  if not coalesce(easy_private.caller_ready(),false) then raise exception 'ACCOUNT_REQUIRED' using errcode='42501'; end if;
  t:=pg_catalog.clock_timestamp();
  delete from easy_private.partner_grants g
    where (g.subject_id=u and g.recorder_id=p_partner) or (g.subject_id=p_partner and g.recorder_id=u);
  get diagnostics n=row_count;
  update easy_mutual_private.requests r set status='cancelled',responded_at=t
    where r.status='pending' and ((r.requester_id=u and r.recipient_id=p_partner) or (r.requester_id=p_partner and r.recipient_id=u));
  get diagnostics cancelled=row_count;
  update easy_mutual_private.requests r set status='revoked',revoked_at=t,revoked_by=u
    where r.status='accepted' and ((r.requester_id=u and r.recipient_id=p_partner) or (r.requester_id=p_partner and r.recipient_id=u));
  -- If the older numeric-link feature is deployed, prevent stale pending
  -- invites FOR THIS PAIR from re-creating a direction after unlink.
  if pg_catalog.to_regclass('easy_private.partner_link_requests') is not null then
    update easy_private.partner_link_requests r set status='cancelled',responded_at=t
      where r.status='pending' and ((r.subject_id=u and r.recorder_id=p_partner) or (r.subject_id=p_partner and r.recorder_id=u));
    get diagnostics old_cancelled=row_count;
  end if;
  if n>0 or cancelled+old_cancelled>0 then
    -- Existing unbound legacy invitation behavior: cancel only the
    -- unlinking actor's own token, never the counterpart's unrelated token.
    delete from easy_private.partner_invites where subject_id=u;
    insert into easy_private.audit(actor_id,target_id,action) values(u,p_partner,'partner_revoke');
  end if;
  return pg_catalog.jsonb_build_object('owner_id',u,'partner_id',p_partner,'revoked',n,'cancelled',cancelled+old_cancelled);
end $$;

create function public.easy_v2_mutual_request(p_email text) returns jsonb
language sql security invoker set search_path='' as $$ select easy_mutual_private.request_email(p_email) $$;
create function public.easy_v2_mutual_request_existing(p_partner uuid) returns jsonb
language sql security invoker set search_path='' as $$ select easy_mutual_private.request_existing(p_partner) $$;
create function public.easy_v2_mutual_list() returns jsonb
language sql stable security invoker set search_path='' as $$ select easy_mutual_private.list_requests() $$;
create function public.easy_v2_mutual_respond(p_request uuid,p_accept boolean) returns jsonb
language sql security invoker set search_path='' as $$ select easy_mutual_private.respond(p_request,p_accept) $$;
create function public.easy_v2_mutual_cancel(p_request uuid) returns jsonb
language sql security invoker set search_path='' as $$ select easy_mutual_private.cancel(p_request) $$;
create function public.easy_v2_mutual_unlink(p_partner uuid) returns jsonb
language sql security invoker set search_path='' as $$ select easy_mutual_private.unlink(p_partner) $$;

revoke all on schema easy_mutual_private from public,anon,authenticated,service_role;
revoke all on all tables in schema easy_mutual_private from public,anon,authenticated,service_role;
revoke all on all functions in schema easy_mutual_private from public,anon,authenticated,service_role;
grant usage on schema easy_mutual_private to authenticated;
grant execute on function easy_mutual_private.request_email(text),easy_mutual_private.request_existing(uuid),
  easy_mutual_private.list_requests(),easy_mutual_private.respond(uuid,boolean),
  easy_mutual_private.cancel(uuid),easy_mutual_private.unlink(uuid) to authenticated;
revoke all on function public.easy_v2_mutual_request(text),public.easy_v2_mutual_request_existing(uuid),
  public.easy_v2_mutual_list(),public.easy_v2_mutual_respond(uuid,boolean),
  public.easy_v2_mutual_cancel(uuid),public.easy_v2_mutual_unlink(uuid) from public,anon,authenticated,service_role;
grant execute on function public.easy_v2_mutual_request(text),public.easy_v2_mutual_request_existing(uuid),
  public.easy_v2_mutual_list(),public.easy_v2_mutual_respond(uuid,boolean),
  public.easy_v2_mutual_cancel(uuid),public.easy_v2_mutual_unlink(uuid) to authenticated;

commit;
