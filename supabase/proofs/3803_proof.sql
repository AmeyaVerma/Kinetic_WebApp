-- After 3803: every line should read ok. Catalog only.
select s k, case when to_regprocedure('public.' || s) is null then 'MISSING' when not has_function_privilege('authenticated', to_regprocedure('public.' || s), 'execute') then 'NOT GRANTED'
                 when has_function_privilege('anon', to_regprocedure('public.' || s), 'execute') then 'OPEN TO VISITORS' else 'ok' end v
  from (values ('portal_must_change_password()'), ('portal_view_as_start(uuid)'), ('portal_staff_overview(uuid)'), ('portal_login_limit_raise(uuid)'), ('portal_staff_login_reset_check(uuid)'), ('portal_staff_logins_close(uuid)'),
               ('portal_staff_all_logins()'), ('portal_log(text,text)'), ('rks_portal_send_paper(text,text,jsonb,uuid)'), ('staff_doc_ask_reject(uuid,text)'), ('staff_portal_papers_held(uuid)')) f(s)
union all select s, case when to_regprocedure('public.' || s) is null then 'MISSING' when has_function_privilege('authenticated', to_regprocedure('public.' || s), 'execute') then 'OPEN' else 'ok' end
  from (values ('_portal_must_change(uuid)'), ('portal_temp_password_mark(uuid,uuid)'), ('_portal_view_as()'), ('_portal_me()'), ('_portal_login_room(uuid)'), ('_portal_note(uuid,uuid,uuid,text,text)'), ('_portal_alert(uuid,text)')) f(s)
union all select t || ' is closed', case when has_table_privilege('authenticated', 'public.' || t, 'select') then 'OPEN' else 'ok' end from (values ('portal_temp_passwords'), ('portal_activity')) x(t)
union all select f || ' reads the viewed login', case when exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = f and prosrc like '%_portal_me()%') then 'ok' else 'MISSING' end from (values ('portal_kind'), ('portal_role'), ('portal_party_id'), ('rks_portal_is_test_login')) x(f)
union all select 'activity is noted in 4 places', case when (select count(*) from pg_trigger where tgname = 'zz_portal_activity') = 4 then 'ok' else 'MISSING' end
union all select 'KYC and the limit hold for every new login', case when exists (select 1 from pg_trigger where tgname = 'portal_login_room') then 'ok' else 'MISSING' end
union all select 'only an Admin changes the login limit', case when exists (select 1 from pg_trigger where tgname = 'portal_login_max') then 'ok' else 'MISSING' end
union all select 'a login request starts as waiting', case when exists (select 1 from pg_policies where tablename = 'portal_login_requests' and policyname = 'portal login requests start waiting' and permissive = 'RESTRICTIVE') then 'ok' else 'MISSING' end
union all select 'the first "view as" is for Admins', case when exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'view_as_portal' and prosrc like '%3803%') then 'ok' else 'MISSING' end
union all select 'a new password leaves history', case when exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'portal_temp_password_mark' and prosrc like '%audit_log%') then 'ok' else 'MISSING' end;
