-- STAGED ONLY: apply AFTER easy_v2_mutual_buddy.sql, with same trusted owner.
-- Do not blindly overwrite a different deployed legacy accept implementation.
-- Exact token hash fence is scoped to subject + accepting recorder, not a
-- nickname, token issuance timestamp estimate or global invite cancellation.
begin;

do $preflight$
declare baseline text; expected text; deployed text;
begin
  if pg_catalog.to_regclass('easy_mutual_private.requests') is null
    or pg_catalog.to_regprocedure('easy_mutual_private.unlink(uuid)') is null then
    raise exception 'MUTUAL_FOUNDATION_REQUIRED';
  end if;
  select p.prosrc into baseline from pg_catalog.pg_proc p
   join pg_catalog.pg_language l on l.oid=p.prolang
   where p.oid=pg_catalog.to_regprocedure('public.easy_v2_partner_accept(text)')
     and p.prosecdef and p.proowner=(select r.oid from pg_catalog.pg_roles r where r.rolname=current_user)
     and l.lanname='plpgsql' and p.prorettype='pg_catalog.void'::pg_catalog.regtype
     and p.proargnames=array['p_token']::text[] and p.proconfig=array['search_path=""']::text[]
     and p.provolatile='v' and p.proparallel='u' and not p.proisstrict;
  expected:=$legacy$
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
$legacy$;
  -- Exactly two verified source bodies: the frozen rehearsal fixture, and
  -- production's same body with one standalone explanatory comment. Do not
  -- collapse whitespace around a line comment; that could conceal a swallowed
  -- statement or unrelated source drift. Fail closed for any other body.
  deployed:=pg_catalog.replace(expected,
    E'\n  perform 1 from easy_private.accounts where user_id in (actor,subject) order by user_id for update;\n',
    E'\n  -- Lock in canonical order so acceptance cannot race account suspension.\n  perform 1 from easy_private.accounts where user_id in (actor,subject) order by user_id for update;\n');
  if baseline is null or (baseline<>expected and baseline<>deployed) then
    raise exception 'LEGACY_ACCEPT_BASELINE_MISMATCH_REVIEW_REQUIRED';
  end if;
  -- Row version touch below deliberately preserves values. Refuse to run
  -- against a different trigger-bearing schema rather than causing side effects.
  if exists(select 1 from pg_catalog.pg_trigger t
           where t.tgrelid=pg_catalog.to_regclass('easy_private.partner_invites') and not t.tgisinternal)
  then raise exception 'LEGACY_INVITE_TRIGGERS_REVIEW_REQUIRED'; end if;
end $preflight$;

create table easy_mutual_private.legacy_token_fences (
  token_hash bytea not null references easy_private.partner_invites(token_hash) on delete cascade,
  subject_id uuid not null,
  recorder_id uuid not null,
  primary key(token_hash,subject_id,recorder_id),
  check(subject_id<>recorder_id)
);
alter table easy_mutual_private.legacy_token_fences enable row level security;
revoke all on easy_mutual_private.legacy_token_fences from public,anon,authenticated,service_role;

-- Preserve signature, owner, grants, all original checks and failure codes.
create or replace function public.easy_v2_partner_accept(p_token text) returns void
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
  -- Lock in canonical order so acceptance cannot race account suspension.
  perform 1 from easy_private.accounts where user_id in (actor,subject) order by user_id for update;
  if not easy_private.caller_ready() or not easy_private.is_active(subject) then
    raise exception 'invalid invitation' using errcode='42501';
  end if;
  -- Recheck under canonical account locks, after any concurrent unlink.
  -- The invalid-token response must not disclose who closed the pair.
  delete from easy_private.partner_invites i
    where i.token_hash=sha256(convert_to(p_token,'UTF8')) and i.expires_at>now() and i.subject_id=subject
      and not exists (select 1 from easy_mutual_private.legacy_token_fences f
                      where f.token_hash=i.token_hash and f.subject_id=subject and f.recorder_id=actor);
  if not found then raise exception 'invalid invitation' using errcode='42501'; end if;
  insert into easy_private.partner_grants(subject_id,recorder_id) values(subject,actor) on conflict do nothing;
  insert into easy_private.audit(actor_id,target_id,action) values(actor,subject,'partner_accept');
end
$$;

-- Existing mutual unlink; only the generic invite handling is hardened.
create or replace function easy_mutual_private.unlink(p_partner uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_mutual_private.actor(); n integer; cancelled integer; accepted_cancelled integer; old_cancelled integer:=0; t timestamptz;
begin
  -- No stale snapshot may miss a token issued before pair locks are acquired.
  -- PostgREST defaults to READ COMMITTED; use it (or equivalent READ UNCOMMITTED).
  if pg_catalog.current_setting('transaction_isolation') not in ('read committed','read uncommitted') then
    raise exception 'RETRY_READ_COMMITTED' using errcode='40001';
  end if;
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
  get diagnostics accepted_cancelled=row_count;
  -- If the older numeric-link feature is deployed, prevent stale pending
  -- invites FOR THIS PAIR from re-creating a direction after unlink.
  if pg_catalog.to_regclass('easy_private.partner_link_requests') is not null then
    update easy_private.partner_link_requests r set status='cancelled',responded_at=t
      where r.status='pending' and ((r.subject_id=u and r.recorder_id=p_partner) or (r.subject_id=p_partner and r.recorder_id=u));
    get diagnostics old_cancelled=row_count;
  end if;
  if n>0 or cancelled+old_cancelled+accepted_cancelled>0 then
    -- Fence both currently outstanding generic invitations just for this
    -- accepting pair. Neither full token is read/returned; unrelated
    -- explicit acceptances and fresh invitations remain valid.
    insert into easy_mutual_private.legacy_token_fences(token_hash,subject_id,recorder_id)
      select i.token_hash,i.subject_id,case when i.subject_id=u then p_partner else u end
      from easy_private.partner_invites i where i.subject_id in(u,p_partner)
      on conflict do nothing;
    -- Physically refresh the same token row without changing its value.
    -- A pre-unlink REPEATABLE READ/SERIALIZABLE accept that cannot see the
    -- inserted fence now conflicts on DELETE and must retry rather than
    -- regranting. RC accepts read the new fence after acquiring the locks.
    update easy_private.partner_invites i set expires_at=i.expires_at
      where i.subject_id in(u,p_partner);
    insert into easy_private.audit(actor_id,target_id,action) values(u,p_partner,'partner_revoke');
  end if;
  return pg_catalog.jsonb_build_object('owner_id',u,'partner_id',p_partner,'revoked',n,'cancelled',cancelled+old_cancelled);
end $$;

-- CREATE OR REPLACE retains original function ACLs. Do not grant additional
-- roles direct access to the legacy token hashes or the fence table.
commit;
