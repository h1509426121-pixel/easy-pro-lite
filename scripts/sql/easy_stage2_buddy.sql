-- ISOLATED MIGRATION DRAFT ONLY. Do not apply to stage or production without
-- approval. Requires V2 mutual grants + V4 canonical sync. No legacy rows changed.
begin;
do $$ begin
 if pg_catalog.to_regprocedure('easy_mutual_private.lock_pair(uuid,uuid)') is null
 or pg_catalog.to_regprocedure('easy_private.lite_sync_validate_change(jsonb,uuid,text)') is null
 or pg_catalog.to_regclass('easy_private.lite_sync_heads') is null
 or pg_catalog.to_regclass('easy_private.lite_username_accounts') is null then raise exception 'STAGE2_FOUNDATION_REQUIRED';end if;
end $$;
create schema easy_stage2_private;
create table easy_stage2_private.codes(
 owner_id uuid primary key references easy_private.accounts(user_id) on delete cascade,
 digest bytea not null unique check(octet_length(digest)=32),
 expires_at timestamptz not null, owner_audit bigint not null
);
create table easy_stage2_private.authored(
 owner_id uuid not null references easy_private.accounts(user_id),
 actor_id uuid not null references easy_private.accounts(user_id),
 item_id text not null, revision bigint not null,
 primary key(owner_id,item_id),check(owner_id<>actor_id)
);
create table easy_stage2_private.receipts(
 actor_id uuid not null references easy_private.accounts(user_id),
 owner_id uuid not null references easy_private.accounts(user_id),
 client_id text not null, digest bytea not null, item_id text not null, revision bigint not null, created_at timestamptz not null default clock_timestamp(),
 primary key(actor_id,owner_id,client_id)
);
alter table easy_stage2_private.codes enable row level security;
alter table easy_stage2_private.authored enable row level security;
alter table easy_stage2_private.receipts enable row level security;
revoke all on schema easy_stage2_private from public,anon,authenticated,service_role;
revoke all on all tables in schema easy_stage2_private from public,anon,authenticated,service_role;

-- Only independently verified V4 account identities, not any legacy alias.
create function easy_stage2_private.ready(u uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select u is not null and coalesce(easy_private.is_active(u),false)
   and exists(select 1 from auth.users x where x.id=u and x.is_anonymous is false)
   and exists(select 1 from easy_private.lite_username_accounts n where n.user_id=u)
   and exists(select 1 from easy_private.accounts a join easy_private.lite_sync_heads h on h.owner_id=a.user_id
     where a.user_id=u and coalesce(a.legacy_profile_id,a.user_id::text)=u::text and h.profile_id=u::text
       and not a.must_change_password)
$$;
create function easy_stage2_private.actor() returns uuid language plpgsql stable security invoker set search_path='' as $$
declare u uuid:=auth.uid();begin
 if not coalesce(easy_private.caller_ready(),false) or not coalesce(easy_stage2_private.ready(u),false)
 or (auth.jwt() ? 'is_anonymous' and auth.jwt()->'is_anonymous' is distinct from 'false'::jsonb)
 then raise exception 'ACCOUNT_REQUIRED' using errcode='42501';end if;return u;
end $$;
create function easy_stage2_private.audit_epoch(u uuid) returns bigint language sql stable security invoker set search_path='' as $$
 select coalesce(max(a.id),0) from easy_private.audit a where a.actor_id=u or a.target_id=u
$$;
create function easy_stage2_private.authorize(u uuid,target uuid) returns void language plpgsql security invoker set search_path='' as $$ begin
 if u=target or target is null then raise exception 'PARTNER_NOT_AUTHORIZED' using errcode='42501';end if;
 perform easy_mutual_private.lock_pair(u,target);
 if u is distinct from easy_stage2_private.actor() or not coalesce(easy_stage2_private.ready(target),false) or easy_mutual_private.grant_mask(u,target)<>3
 then raise exception 'PARTNER_NOT_AUTHORIZED' using errcode='42501';end if;
end $$;
create function public.easy_stage2_buddy_capability() returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_stage2_private.actor();begin return jsonb_build_object('owner_id',u,'version',1);end $$;
create function public.easy_stage2_buddy_code() returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_stage2_private.actor();code text;expiry timestamptz:=clock_timestamp()+interval '30 minutes';begin
 if not easy_mutual_private.rate_ok(u) then return jsonb_build_object('owner_id',u,'status','rate_limited');end if;
 perform easy_mutual_private.lock_pair(u,u);
 if u is distinct from easy_stage2_private.actor() then raise exception 'ACCOUNT_REQUIRED' using errcode='42501';end if;
 -- 32 hexadecimal characters / UUID randomness, only digest retained.
 code:=upper(replace(gen_random_uuid()::text,'-',''));
 insert into easy_stage2_private.codes(owner_id,digest,expires_at,owner_audit)
 values(u,sha256(convert_to(code,'UTF8')),expiry,easy_stage2_private.audit_epoch(u))
 on conflict(owner_id) do update set digest=excluded.digest,expires_at=excluded.expires_at,owner_audit=excluded.owner_audit;
 return jsonb_build_object('owner_id',u,'status','ready','code',code,'expires_at',expiry);
end $$;
create function public.easy_stage2_buddy_claim(p_code text) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_stage2_private.actor();target uuid;d bytea;r easy_stage2_private.codes%rowtype;begin
 if not easy_mutual_private.rate_ok(u) then return jsonb_build_object('owner_id',u,'status','rate_limited');end if;
 if p_code is null or p_code !~ '^[0-9A-F]{32}$' then return jsonb_build_object('owner_id',u,'status','not_found');end if;
 d:=sha256(convert_to(p_code,'UTF8'));
 select owner_id into target from easy_stage2_private.codes where digest=d;
 if not found or target=u then return jsonb_build_object('owner_id',u,'status','not_found');end if;
 perform easy_mutual_private.lock_pair(u,target);
 if u is distinct from easy_stage2_private.actor() or not coalesce(easy_stage2_private.ready(target),false) then return jsonb_build_object('owner_id',u,'status','not_found');end if;
 select * into r from easy_stage2_private.codes where owner_id=target and digest=d for update;
 if not found or r.expires_at<=clock_timestamp() or r.owner_audit<>easy_stage2_private.audit_epoch(target) then
  return jsonb_build_object('owner_id',u,'status','not_found');
 end if;
 -- Owner knowingly created code; claimant explicitly consents. One-use code,
 -- atomic reciprocal grants. Existing revoke/audit invalidates unclaimed code.
 delete from easy_stage2_private.codes where owner_id=target;
 insert into easy_private.partner_grants(subject_id,recorder_id) values(target,u),(u,target) on conflict do nothing;
 insert into easy_private.audit(actor_id,target_id,action) values(u,target,'partner_accept');
 return jsonb_build_object('owner_id',u,'status','accepted');
end $$;
create function public.easy_stage2_buddy_cancel_code() returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_stage2_private.actor();begin perform easy_mutual_private.lock_pair(u,u);
 if u is distinct from easy_stage2_private.actor() then raise exception 'ACCOUNT_REQUIRED' using errcode='42501';end if;
 delete from easy_stage2_private.codes where owner_id=u;
 return jsonb_build_object('owner_id',u,'status','cancelled');end $$;

-- Today's *synced* plan only; prior metric for the same exact movement, not
-- arbitrary date ranges/history/notes/full documents. Fixed trial timezone.
create function public.easy_stage2_buddy_today(p_owner uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_stage2_private.actor();today date:=(now() at time zone 'Asia/Shanghai')::date;
 scheme jsonb;day jsonb;m jsonb;move_id text;prior jsonb;result jsonb:='[]';mine jsonb;depth int:=0;
begin
 perform easy_stage2_private.authorize(u,p_owner);
 select r.value into scheme from easy_private.lite_sync_rows r where r.owner_id=p_owner and r.kind='scheme' and not r.deleted
 and r.value->>'entryType'='planScheme' and r.value->'archived' is distinct from 'true'::jsonb
 order by (r.value->'active'='true'::jsonb) desc nulls last,r.value->>'updatedAt' desc nulls last,r.item_id limit 1;
 while scheme is not null and scheme->>'weekStart'>today::text and scheme->>'previousSchemeId' is not null loop
  depth:=depth+1;if depth>20 then raise exception 'STAGE2_PLAN_INVALID';end if;
  select r.value into scheme from easy_private.lite_sync_rows r where r.owner_id=p_owner and r.kind='scheme' and not r.deleted and r.item_id=scheme->>'previousSchemeId';
 end loop;
 day:=scheme->'days'->(extract(isodow from today)::int)::text;
 if day->'isFreeDay' is distinct from 'true'::jsonb and jsonb_typeof(day->'moves')='array' then
  for m in select value from jsonb_array_elements(day->'moves') limit 100 loop
   move_id:=m->>'id';if move_id is null then continue;end if;
   select jsonb_build_object('weight',r.value->'weight','mode',r.value->'mode','equipmentId',r.value->'equipmentId','perSide',r.value->'perSide')
    into prior from easy_private.lite_sync_rows r where r.owner_id=p_owner and r.kind='set' and not r.deleted
      and r.value->>'movementId'=move_id and r.value->>'day'<today::text and jsonb_typeof(r.value->'weight')='number'
      and r.value->>'mode' in('total','plates','dumbbell','assisted','bar','body') and jsonb_typeof(r.value->'equipmentId')='string' and jsonb_typeof(r.value->'perSide')='boolean'
    order by r.value->>'day' desc,r.value->>'createdAt' desc,r.item_id desc limit 1;
   result:=result||jsonb_build_array(jsonb_build_object('movementId',move_id,'name',left(coalesce(m->>'name',''),100),
      'target',left(coalesce(m->>'target',''),150),'previous',prior));
  end loop;
 end if;
 -- Only caller's still-authored rows, not owner/other buddy sets. An owner
 -- modification changes revision and ends helper edit access for that row.
 select coalesce(jsonb_agg(jsonb_build_object('id',r.item_id,'revision',r.revision::text,
   'movementId',r.value->>'movementId','name',r.value->>'movementName','weight',r.value->'weight','reps',r.value->'reps','mode',r.value->'mode',
   'equipmentId',r.value->'equipmentId','perSide',r.value->'perSide') order by r.revision),'[]'::jsonb) into mine
 from (select s.* from easy_private.lite_sync_rows s join easy_stage2_private.authored a on a.owner_id=s.owner_id and a.item_id=s.item_id
  and a.revision=s.revision where s.owner_id=p_owner and a.actor_id=u and s.kind='set' and not s.deleted and s.value->>'day'=today::text limit 200) r;
 return jsonb_build_object('owner_id',p_owner,'actor_id',u,'day',today::text,'plan',result,'mine',mine);
end $$;

-- New groups go directly into owner's V4 canonical rows; never mutate V2
-- immutable delivery journal. Stable helper receipt and owner lock guarantee CAS.
create function public.easy_stage2_buddy_submit(p_owner uuid,p_client_id text,p_set jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_stage2_private.actor();h easy_private.lite_sync_heads%rowtype;old easy_stage2_private.receipts%rowtype;
 payload jsonb;d bytea;item text;rev bigint;stamp text;today text:=(now() at time zone 'Asia/Shanghai')::date::text;begin
 perform easy_stage2_private.authorize(u,p_owner);
 if p_client_id is null or p_client_id !~ '^[A-Za-z0-9:_-]{1,128}$' then raise exception 'INVALID_LITE_CLIENT_ID';end if;
 payload:=easy_private.lite_partner_validate_set(p_set);
 d:=sha256(convert_to(jsonb_build_object('kind','create','payload',payload)::text,'UTF8'));
 select * into old from easy_stage2_private.receipts where actor_id=u and owner_id=p_owner and client_id=p_client_id;
 if found then
  if old.digest<>d then raise exception 'LITE_CLIENT_ID_CONFLICT';end if;
  return jsonb_build_object('owner_id',p_owner,'entry_id',old.item_id,'duplicate',true);
 end if;
 -- Do not create orphan custom movement IDs or mutate an owner's catalogue.
 -- Existing custom movements must belong to the recipient; standard IDs
 -- are the exact immutable public catalogue included in the Stage1 trial.
 if not (payload->>'movementId'=any(array['preset:bench-press','preset:chest-supported-row','preset:machine-chest-press','preset:machine-curl','preset:machine-lateral-raise','preset:leg-press','preset:barbell-curl','preset:hammer-curl','preset:dumbbell-extension','preset:dumbbell-shoulder-press','preset:dumbbell-curl','preset:dumbbell-bench-press','preset:dumbbell-incline-press','preset:dumbbell-row','preset:dumbbell-lateral-raise','preset:goblet-squat','preset:dumbbell-romanian-deadlift','preset:leg-extension','preset:seated-leg-curl','preset:pec-deck-fly','preset:lower-chest-fly','preset:machine-reverse-fly','preset:barbell-row','preset:barbell-overhead-press','preset:cable-fly','preset:lat-pulldown','preset:seated-cable-row','preset:cable-lateral-raise','preset:triceps-pushdown','preset:face-pull','preset:pull-up','preset:assisted-pull-up','preset:assisted-dip','preset:hip-adduction','preset:hip-abduction','preset:smith-squat','preset:smith-bench-press','preset:smith-romanian-deadlift','preset:dead-bug','preset:plank','preset:bird-dog','preset:core-training','preset:hanging-leg-raise','preset:hanging-knee-raise','preset:hanging-straight','preset:chin-up','preset:neutral-pull','preset:scapular-pull','preset:hang','preset:straight-pulldown','preset:one-cable-row','preset:one-pulldown','preset:low-fly','preset:high-fly','preset:reverse-cable','preset:front-cable','preset:cable-curl','preset:rope-curl','preset:rope-extension','preset:cable-crunch','preset:woodchop','preset:pallof','preset:kickback','preset:cable-abduction','preset:smith-incline','preset:smith-press','preset:smith-lunge','preset:smith-calf','preset:prone-row','preset:db-reverse','preset:wrist','preset:reverse-wrist','preset:deadlift','preset:push-up','preset:incline-push','preset:squat','preset:lunge','preset:bridge','preset:single-bridge','preset:crunch','preset:reverse-crunch','preset:lying-raise','preset:side-plank','preset:farmers-walk','preset:suitcase-carry','preset:barbell-squat','preset:barbell-incline-press','preset:barbell-hip-thrust','preset:barbell-romanian-deadlift','preset:machine-hip-thrust','preset:hack-squat','preset:lying-leg-curl','preset:machine-calf-raise','preset:machine-shoulder-press','preset:dumbbell-fly','preset:dumbbell-bulgarian-split-squat','preset:dips']) or
    exists(select 1 from easy_private.lite_sync_rows r where r.owner_id=p_owner and r.kind='movement' and not r.deleted
      and r.item_id=payload->>'movementId' and r.value->>'name'=payload->>'movementName')) then
   raise exception 'INVALID_LITE_MOVEMENT' using errcode='22023';
 end if;
 if payload->>'day'<>today then raise exception 'STAGE2_TODAY_ONLY';end if;
 if (select count(*) from easy_stage2_private.receipts where owner_id=p_owner and actor_id=u and created_at>clock_timestamp()-interval '1 day')>=500 then raise exception 'STAGE2_RECORD_LIMIT';end if;
 select * into strict h from easy_private.lite_sync_heads where owner_id=p_owner;
 item:='lite-partner:'||gen_random_uuid()::text;rev:=h.revision+1;stamp:=to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 payload:=payload||jsonb_build_object('id',item,'profileId',h.profile_id,'createdAt',stamp,'updatedAt',stamp);
 perform easy_private.lite_sync_validate_change(jsonb_build_object('kind','set','id',item,'expected','0','deleted',false,'value',payload),p_owner,h.profile_id);
 insert into easy_private.lite_sync_rows(owner_id,kind,item_id,revision,deleted,value) values(p_owner,'set',item,rev,false,payload);
 update easy_private.lite_sync_heads set revision=rev where owner_id=p_owner;
 insert into easy_stage2_private.authored values(p_owner,u,item,rev);
 insert into easy_stage2_private.receipts(actor_id,owner_id,client_id,digest,item_id,revision) values(u,p_owner,p_client_id,d,item,rev);
 return jsonb_build_object('owner_id',p_owner,'entry_id',item,'duplicate',false);
end $$;

-- Only own authored row, exact latest revision, strictly limited mutable
-- fields (weight/reps). Never change the owner, date, movement, plan, note.
create function public.easy_stage2_buddy_edit(p_owner uuid,p_item text,p_expected text,p_client_id text,p_weight numeric,p_reps numeric) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=easy_stage2_private.actor();r easy_private.lite_sync_rows%rowtype;h easy_private.lite_sync_heads%rowtype;
 old easy_stage2_private.receipts%rowtype;payload jsonb;d bytea;rev bigint;stamp text;begin
 perform easy_stage2_private.authorize(u,p_owner);
 if p_item is null or p_item !~ '^lite-partner:[0-9a-f-]{36}$' or p_expected is null or p_expected !~ '^[1-9][0-9]{0,18}$' or p_client_id is null or p_client_id !~ '^[A-Za-z0-9:_-]{1,128}$'
 then raise exception 'INVALID_LITE_CLIENT_ID';end if;
 d:=sha256(convert_to(jsonb_build_object('kind','edit','item',p_item,'expected',p_expected,'weight',p_weight,'reps',p_reps)::text,'UTF8'));
 select * into old from easy_stage2_private.receipts where actor_id=u and owner_id=p_owner and client_id=p_client_id;
 if found then
  if old.digest<>d then raise exception 'LITE_CLIENT_ID_CONFLICT';end if;
  return jsonb_build_object('owner_id',p_owner,'entry_id',old.item_id,'revision',old.revision::text,'duplicate',true);
 end if;
 if (select count(*) from easy_stage2_private.receipts where owner_id=p_owner and actor_id=u and created_at>clock_timestamp()-interval '1 day')>=500 then raise exception 'STAGE2_RECORD_LIMIT';end if;
 select s.* into r from easy_private.lite_sync_rows s join easy_stage2_private.authored a on a.owner_id=s.owner_id and a.item_id=s.item_id
 and a.revision=s.revision where s.owner_id=p_owner and a.actor_id=u and s.kind='set' and not s.deleted and s.item_id=p_item
 and s.revision=p_expected::bigint and s.value->>'day'=(now() at time zone 'Asia/Shanghai')::date::text;
 if not found then raise exception 'PARTNER_NOT_AUTHORIZED' using errcode='42501';end if;
 payload:=easy_private.lite_partner_validate_set((r.value-array['id','profileId','createdAt','updatedAt'])||jsonb_build_object('weight',p_weight,'reps',p_reps));
 select * into strict h from easy_private.lite_sync_heads where owner_id=p_owner;
 rev:=h.revision+1;stamp:=to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 payload:=payload||jsonb_build_object('id',p_item,'profileId',h.profile_id,'createdAt',r.value->'createdAt','updatedAt',stamp);
 perform easy_private.lite_sync_validate_change(jsonb_build_object('kind','set','id',p_item,'expected',p_expected,'deleted',false,'value',payload),p_owner,h.profile_id);
 update easy_private.lite_sync_rows set revision=rev,value=payload,updated_at=clock_timestamp() where owner_id=p_owner and kind='set' and item_id=p_item;
 update easy_private.lite_sync_heads set revision=rev where owner_id=p_owner;
 update easy_stage2_private.authored set revision=rev where owner_id=p_owner and item_id=p_item;
 insert into easy_stage2_private.receipts(actor_id,owner_id,client_id,digest,item_id,revision) values(u,p_owner,p_client_id,d,p_item,rev);
 return jsonb_build_object('owner_id',p_owner,'entry_id',p_item,'revision',rev::text,'duplicate',false);
end $$;
revoke all on all functions in schema easy_stage2_private from public,anon,authenticated,service_role;
revoke all on function public.easy_stage2_buddy_capability(),public.easy_stage2_buddy_code(),public.easy_stage2_buddy_claim(text),public.easy_stage2_buddy_cancel_code(),public.easy_stage2_buddy_today(uuid),public.easy_stage2_buddy_submit(uuid,text,jsonb),public.easy_stage2_buddy_edit(uuid,text,text,text,numeric,numeric) from public,anon,authenticated,service_role;
grant execute on function public.easy_stage2_buddy_capability(),public.easy_stage2_buddy_code(),public.easy_stage2_buddy_claim(text),public.easy_stage2_buddy_cancel_code(),public.easy_stage2_buddy_today(uuid),public.easy_stage2_buddy_submit(uuid,text,jsonb),public.easy_stage2_buddy_edit(uuid,text,text,text,numeric,numeric) to authenticated;
commit;
