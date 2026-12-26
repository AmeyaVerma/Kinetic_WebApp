-- After 3812: every line should read ok. Catalog only.
select f || ' asks the switch' k, case when exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = f and prosrc like '%\_portal\_rules\_on(%') then 'ok' else 'MISSING' end v
  from (values ('_portal_view_as'), ('portal_view_as_start'), ('_portal_login_room'), ('tg_portal_login_room'), ('portal_log'), ('tg_portal_activity'), ('rks_portal_send_paper'), ('_portal_alert'), ('_portal_staff_can'), ('portal_staff_login_finish'),
               ('decide_login_request'), ('tg_portal_message_to_staff'), ('portal_profile'), ('view_as_portal')) x(f)
union all select 'a paper keeps its NVOCC booking', case when exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'rks_portal_send_paper' and prosrc like '%t.booking_id%') then 'ok' else 'MISSING' end
union all select s || ' is internal', case when has_function_privilege('authenticated', to_regprocedure('public.' || s), 'execute') then 'OPEN' else 'ok' end
  from (values ('_portal_view_as()'), ('_portal_login_room(uuid)'), ('_portal_alert(uuid,text)'), ('_portal_staff_can(uuid,uuid)')) x(s);
