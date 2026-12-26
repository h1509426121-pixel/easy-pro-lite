-- Preserve existing login identity independently of future HMAC key rotation.
-- The exact persisted synthetic Auth email is service-only; never return real
-- personal email addresses or provide a public account directory.
begin;
create function public.easy_v4_username_lookup(p_name text)
returns text language sql stable security definer set search_path='' as $$
  select u.email
  from easy_private.lite_username_accounts n
  join auth.users u on u.id=n.user_id
  where n.account_name=p_name
    and u.email ~ '^[0-9a-f]{64}@username[.]easypro[.]local$'
    and u.raw_app_meta_data->>'easy_username_v4'=n.account_name
$$;
revoke all on function public.easy_v4_username_lookup(text) from public,anon,authenticated,service_role;
grant execute on function public.easy_v4_username_lookup(text) to service_role;
commit;
