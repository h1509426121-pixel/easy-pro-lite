-- REVIEW ONLY. This is a schema uninstall, NOT the routine rollback.
-- Only after the pause has been applied, in-flight calls have drained,
-- verified backup is available, and all clients are on sync-disabled builds.
-- If *any* nutrition data/head/receipt exists, this transaction STOPs.
-- Never use CASCADE; never drop schema easy_private.
begin;
set local lock_timeout = '5s';
lock table easy_private.lite_nutrition_heads,
  easy_private.lite_nutrition_logs,
  easy_private.lite_nutrition_receipts in access exclusive mode;
do $$
begin
 if exists(select 1 from easy_private.lite_nutrition_heads)
 or exists(select 1 from easy_private.lite_nutrition_logs)
 or exists(select 1 from easy_private.lite_nutrition_receipts) then
  raise exception 'Nutrition data or revisions exist; retain schema and use pause rollback';
 end if;
end $$;
drop function public.easy_lite_nutrition_push(jsonb);
drop function public.easy_lite_nutrition_pull(text);
drop function easy_private.nutrition_validate_op(jsonb);
drop table easy_private.lite_nutrition_receipts;
drop table easy_private.lite_nutrition_logs;
drop table easy_private.lite_nutrition_heads;
commit;
