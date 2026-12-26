-- Easy Pro Lite: optional diagnostics and voluntary feedback only.
-- Additive: no access to or mutations of any of the existing gym/backup tables.
-- Apply only after isolated permission + REST tests. Do not use service keys in apps.
-- Admin reads from the SQL connection; clients can only insert an explicit payload
-- with Prefer: return=minimal. The UUID is a random per-report dedupe id, NOT an
-- installation or account id. Duplicate primary key (23505) means that id exists.
begin;

create schema easy_lite_diagnostics_private;
revoke all on schema easy_lite_diagnostics_private from public,anon,authenticated,service_role;

-- Fixed, coarse aggregate data. No arbitrary keys, strings, nested objects,
-- timestamps, installation/user identifiers, or raw diagnostics.
create function easy_lite_diagnostics_private.valid_metrics(p_metrics jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare
  v_pair record;
  v_n numeric;
  v_total numeric:=0;
  v_keys constant text[]:=array[
    'training_open','map_open','data_open','plan_open','set_open',
    'set_save_ok','set_save_fail','set_save_cancel','set_clicks','set_seconds','set_timed_ok',
    'storage_error','sync_error'
  ];
begin
  if p_metrics is null or pg_catalog.jsonb_typeof(p_metrics) is distinct from 'object'
    or pg_catalog.octet_length(p_metrics::text)>512 then return false; end if;
  for v_pair in select key,value from pg_catalog.jsonb_each(p_metrics) loop
    if not(v_pair.key=any(v_keys))
      or pg_catalog.jsonb_typeof(v_pair.value) is distinct from 'number' then return false; end if;
    v_n:=v_pair.value::text::numeric;
    if v_n<0 or v_n>604800 or pg_catalog.trunc(v_n)<>v_n then return false; end if;
    v_total:=v_total+v_n;
    if v_total>1000000 then return false; end if;
  end loop;
  return v_total>0;
end $$;
revoke all on function easy_lite_diagnostics_private.valid_metrics(jsonb) from public,anon,authenticated,service_role;
grant execute on function easy_lite_diagnostics_private.valid_metrics(jsonb) to anon,authenticated;

create table public.easy_lite_feedback (
  report_id uuid primary key,
  app_version text not null check(app_version ~ '^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$'),
  category text not null check(category in ('issue','suggestion','other')),
  message text not null check(pg_catalog.char_length(message) between 1 and 1000
    and message ~ '[^[:space:]]'
    and pg_catalog.translate(message, E'\n\r\t', '') !~ '[[:cntrl:]]'),
  received_day date not null default (pg_catalog.statement_timestamp() at time zone 'UTC')::date
);
create table public.easy_lite_usage_reports (
  report_id uuid primary key,
  app_version text not null check(app_version ~ '^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$'),
  week_start date not null check(week_start>=date '2020-01-01' and week_start<date '2100-01-01'
    and extract(isodow from week_start)=1),
  metrics jsonb not null check(easy_lite_diagnostics_private.valid_metrics(metrics)),
  received_day date not null default (pg_catalog.statement_timestamp() at time zone 'UTC')::date
);
create index easy_lite_feedback_received_day_idx on public.easy_lite_feedback(received_day);
create index easy_lite_usage_reports_received_day_idx on public.easy_lite_usage_reports(received_day);

alter table public.easy_lite_feedback enable row level security;
alter table public.easy_lite_usage_reports enable row level security;
-- Supabase project default grants can include much more than intended;
-- remove them explicitly, then grant only client-supplied columns.
revoke all on public.easy_lite_feedback,public.easy_lite_usage_reports from public,anon,authenticated,service_role;
grant insert(report_id,app_version,category,message) on public.easy_lite_feedback to anon,authenticated;
grant insert(report_id,app_version,week_start,metrics) on public.easy_lite_usage_reports to anon,authenticated;
create policy easy_lite_feedback_insert on public.easy_lite_feedback
  for insert to anon,authenticated with check (true);
create policy easy_lite_usage_reports_insert on public.easy_lite_usage_reports
  for insert to anon,authenticated with check (true);
-- Intentionally no SELECT, UPDATE, DELETE, or RETURNING permission/policy for clients.

-- A bounded global allowance protects the tiny private app from unbounded writes.
-- No IP, fingerprint, login, device id, or user data is needed for rate control.
-- An attacker can temporarily exhaust a day's allowance; client must treat such
-- telemetry/feedback failure as nonblocking, not training failure. If retries
-- hit a failed write (including duplicate PK), transaction rollback keeps quota.
create table easy_lite_diagnostics_private.daily_intake (
  relation text not null check(relation in ('easy_lite_feedback','easy_lite_usage_reports')),
  utc_day date not null,
  submissions integer not null check(submissions between 1 and 500),
  primary key(relation,utc_day)
);
alter table easy_lite_diagnostics_private.daily_intake enable row level security;
revoke all on easy_lite_diagnostics_private.daily_intake from public,anon,authenticated,service_role;
create function easy_lite_diagnostics_private.check_intake()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_n integer;
begin
  if TG_TABLE_SCHEMA<>'public' or TG_TABLE_NAME not in ('easy_lite_feedback','easy_lite_usage_reports')
    or TG_OP<>'INSERT' or TG_WHEN<>'BEFORE' or TG_LEVEL<>'ROW' then
    raise exception 'DIAGNOSTICS_TRIGGER_SCOPE' using errcode='42501';
  end if;
  new.received_day:=(pg_catalog.statement_timestamp() at time zone 'UTC')::date;
  insert into easy_lite_diagnostics_private.daily_intake as q(relation,utc_day,submissions)
    values(TG_TABLE_NAME,new.received_day,1)
    on conflict(relation,utc_day) do update set submissions=q.submissions+1
      where q.submissions<500
    returning submissions into v_n;
  if v_n is null then raise exception 'DIAGNOSTICS_DAILY_LIMIT' using errcode='54000'; end if;
  return new;
end $$;
revoke all on function easy_lite_diagnostics_private.check_intake() from public,anon,authenticated,service_role;
create trigger easy_lite_feedback_intake before insert on public.easy_lite_feedback
  for each row execute function easy_lite_diagnostics_private.check_intake();
create trigger easy_lite_usage_intake before insert on public.easy_lite_usage_reports
  for each row execute function easy_lite_diagnostics_private.check_intake();

-- Owner can query coarse summaries by received_day/week_start. For retention,
-- decide a policy before production; indices permit owner-only dated purging.
-- Explicit feedback may contain what users type voluntarily; present as text
-- (never HTML/instructions), keep out of training/analytics tables.
commit;
