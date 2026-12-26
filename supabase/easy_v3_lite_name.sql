-- Isolated candidate only. Does not write a training profile, legacy claim,
-- role, grant or other user's name. Apply only after test/approval.
begin;

create or replace function public.easy_v3_lite_set_name(p_name text)
returns jsonb
language plpgsql security definer
set search_path to ''
as $function$
declare
  v_owner uuid := auth.uid();
  v_name text;
  -- Same visible-label contract as guestAdoption.normalizeLiteNickname.
  -- No control characters, Unicode format controls, bidi overrides or line
  -- separator. A name is not an identity/permission signal.
  v_unsafe text := U&'[\0001-\001f\007f-\009f\00ad\0600-\0605\061c\06dd\070f\0890-\0891\08e2\180e\200b-\200f\2028-\202e\2060-\2064\2066-\206f\feff\fff9-\fffb\+0110bd\+0110cd\+013430-\+01343f\+01bca0-\+01bca3\+01d173-\+01d17a\+0e0001\+0e0020-\+0e007f]';
  v_trim text := U&'^[ \00a0\1680\2000-\200a\202f\205f\3000]+|[ \00a0\1680\2000-\200a\202f\205f\3000]+$';
begin
  if v_owner is null or not coalesce(easy_private.caller_ready(), false)
     or coalesce(auth.jwt()->>'is_anonymous','false') <> 'false' then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  if p_name is null or p_name ~ v_unsafe then
    raise exception 'INVALID_LITE_NAME' using errcode='22023';
  end if;
  v_name := pg_catalog.regexp_replace(p_name, v_trim, '', 'g');
  if pg_catalog.char_length(v_name) not between 1 and 40 then
    raise exception 'INVALID_LITE_NAME' using errcode='22023';
  end if;
  -- Same row lock as account suspension/authorization changes. Revalidate the
  -- session and owner after locking; the client cannot supply an owner ID.
  perform 1 from easy_private.accounts where user_id=v_owner for update;
  if not found or not coalesce(easy_private.caller_ready(),false)
     or coalesce(auth.jwt()->>'is_anonymous','false') <> 'false' then
    raise exception 'ACCOUNT_REQUIRED' using errcode='42501';
  end if;
  update easy_private.accounts set display_name=v_name where user_id=v_owner;
  if not found then raise exception 'ACCOUNT_REQUIRED' using errcode='42501'; end if;
  return pg_catalog.jsonb_build_object('owner_id', v_owner, 'display_name', v_name);
end
$function$;

revoke all on function public.easy_v3_lite_set_name(text) from public, anon, authenticated, service_role;
grant execute on function public.easy_v3_lite_set_name(text) to authenticated;
comment on function public.easy_v3_lite_set_name(text) is
  'Explicit authenticated caller updates only own display label, not profile identity, legacy claims, training documents or grants.';

commit;
