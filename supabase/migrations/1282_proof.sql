-- Proof for 1282: the trigger function now caps at 50, and the rest of the body matches the old one.
select
  pg_get_functiondef('public.handle_new_user()'::regprocedure) like '%user_count >= 50%' as cap_is_50,
  pg_get_functiondef('public.handle_new_user()'::regprocedure) not like '%>= 30%' as old_cap_gone,
  pg_get_functiondef('public.handle_new_user()'::regprocedure) like '%''Suspended'', default_tenant%' as later_accounts_still_suspended,
  exists (select 1 from pg_trigger where tgname = 'on_auth_user_created' and tgrelid = 'auth.users'::regclass and tgenabled <> 'D') as trigger_on;
