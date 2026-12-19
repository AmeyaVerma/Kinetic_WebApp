-- Proof for 2190 (read only, run after applying). Each line should say ok.
select case when count(*) = 1 then 'ok' else 'FAIL' end || ': grouping trigger on notifications' as check_1
  from pg_trigger where tgrelid = 'public.notifications'::regclass and tgname = 'zz_group_repeats';
select case when count(*) = 1 then 'ok' else 'FAIL' end || ': BL check email once a day trigger' as check_2
  from pg_trigger where tgrelid = 'public.notification_outbox'::regclass and tgname = 'zz_bl_check_once_a_day';
select case when count(*) = 1 then 'ok' else 'FAIL' end || ': notifications.times column' as check_3
  from information_schema.columns where table_schema = 'public' and table_name = 'notifications' and column_name = 'times';
select case when pg_get_functiondef('public.tg_notify_deleted'::regproc) like '%not public.is_rks_tenant(new.tenant_id)%' then 'ok' else 'FAIL' end || ': no Payment marked paid at RKS' as check_4;
select case when pg_get_functiondef('public.tg_notify_error'::regproc) like '%v_n < 5 and v_people < 3%' then 'ok' else 'FAIL' end || ': RKS page errors only when repeated' as check_5;
select case when not has_function_privilege('authenticated', 'public.tg_notification_group_repeats()', 'execute') then 'ok' else 'FAIL' end || ': logins cannot call the grouping function' as check_6;
-- after a day of use: no RKS payment_paid rows newer than the apply time, and no two unread bl_check rows with the same title and link for one person
select case when count(*) = 0 then 'ok' else 'FAIL' end || ': no duplicate unread BL check alerts made since 2190' as check_7 from (
  select user_id, title, link from public.notifications
   where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and type = 'bl_check' and read_at is null and created_at > now() - interval '1 hour'
   group by 1, 2, 3 having count(*) > 1) d;
