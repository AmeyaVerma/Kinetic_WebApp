-- 3450 (security check, 25 Dec): signing PIN tries are counted in one step, before the PIN is checked.
-- Before, sign-document read the count, checked the PIN and then wrote count + 1, so many guesses sent at the same moment were all counted as one
-- and the "5 tries" lock could be passed. Now each try first takes its place here; the row lock makes them queue.
-- Hands back the number of this try, or null when the PIN is locked. A finished lock starts again from 1. Only the server (service role) may call it.
create or replace function public.signing_pin_attempt(p_user uuid, p_max int default 5, p_minutes int default 15) returns int
language sql volatile security invoker set search_path to 'public' as $$
  update public.signing_pins s
     set failed_attempts = case when s.locked_until is not null then 1 else s.failed_attempts + 1 end,
         locked_until = case when (case when s.locked_until is not null then 1 else s.failed_attempts + 1 end) >= p_max
                             then now() + make_interval(mins => p_minutes) end
   where s.user_id = p_user and (s.locked_until is null or s.locked_until <= now())
  returning s.failed_attempts
$$;
revoke all on function public.signing_pin_attempt(uuid, int, int) from public, anon, authenticated;
grant execute on function public.signing_pin_attempt(uuid, int, int) to service_role;

-- 12 left-over "before" copies had no row security. Nobody signed in could read them (no grants), so nothing leaked; this closes the door for good.
do $$ declare t text; begin
  foreach t in array array['_functions_1270_before','_functions_1264_before','_kr7_items_before','_functions_1265_before','_kr8_gstin_before','_functions_1273_before',
    '_functions_1268_before','_copy_1263','_policies_1260_before','_fx_merge_1380','_access_2800_before','_membership_2801_before'] loop
    if to_regclass('public.' || t) is not null then execute format('alter table public.%I enable row level security', t); end if;
  end loop;
end $$;

notify pgrst, 'reload schema'; -- so the server sees the new function at once
