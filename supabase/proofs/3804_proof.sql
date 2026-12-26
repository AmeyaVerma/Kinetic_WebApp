-- After 3804: should read ok. Catalog only.
select 'rks_portal_sheet() for signed-in only' k, case when to_regprocedure('public.rks_portal_sheet()') is null then 'MISSING' when has_function_privilege('anon', 'public.rks_portal_sheet()', 'execute') then 'OPEN TO VISITORS'
  when has_function_privilege('authenticated', 'public.rks_portal_sheet()', 'execute') then 'ok' else 'NOT GRANTED' end v;
