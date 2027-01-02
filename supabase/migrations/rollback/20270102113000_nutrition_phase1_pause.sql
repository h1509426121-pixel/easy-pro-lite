-- REVIEW ONLY. Do not run without separate authorization.
-- Preferred rollback after any nutrition data may have been synced.
-- Keep the three tables, revision cursors and receipts intact.
-- First prepare a newer OTA with VITE_EASY_NUTRITION_SYNC_V1=false;
-- if emergency isolation is required, revoke immediately.
begin;
revoke execute on function public.easy_lite_nutrition_push(jsonb),
  public.easy_lite_nutrition_pull(text)
  from public, anon, authenticated, service_role;
commit;
-- Existing in-flight transactions may finish; inspect sessions and wait.
-- No old functions/tables or client storage are changed.
-- Resuming requires a new approval and restoration of the original contract:
-- grant execute on function public.easy_lite_nutrition_push(jsonb),
--   public.easy_lite_nutrition_pull(text) to authenticated;
