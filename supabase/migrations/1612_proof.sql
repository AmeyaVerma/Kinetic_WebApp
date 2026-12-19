-- 1612 proof: read-only checks after applying 1612_rks_mnr_pendency_fpod_dates.sql. Every row should say true.
select 'ff_containers has fpod_in_on and fpod_out_on (date)' as check,
  (select count(*) = 2 from information_schema.columns where table_schema = 'public' and table_name = 'ff_containers'
     and column_name in ('fpod_in_on', 'fpod_out_on') and data_type = 'date') as ok
union all select 'set_ff_container_dates accepts the FPOD dates and keeps the staff-only rule',
  (select prosrc ~ '''fpod_in_on'', ''fpod_out_on''' and prosrc ~ 'Only company staff can change container dates' and prosecdef
     from pg_proc where oid = 'public.set_ff_container_dates(uuid,text,jsonb)'::regprocedure)
union all select 'set_ff_container_dates still open to logins, closed to anon',
  has_function_privilege('authenticated', 'public.set_ff_container_dates(uuid,text,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.set_ff_container_dates(uuid,text,jsonb)', 'execute')
union all select 'rks_mnr_boxes exists, open to logins, closed to anon',
  to_regprocedure('public.rks_mnr_boxes()') is not null
  and has_function_privilege('authenticated', 'public.rks_mnr_boxes()', 'execute')
  and not has_function_privilege('anon', 'public.rks_mnr_boxes()', 'execute')
union all select 'rks_mnr_boxes returns the FPOD name, port ids and FPOD dates after the 1292 columns',
  pg_get_function_result(to_regprocedure('public.rks_mnr_boxes()')) ~ 'return_depot text, transporter text, fpod text, pod_port_id uuid, fpod_port_id uuid, fpod_in_on date, fpod_out_on date'
union all select 'still the 1264 gate and the left join on containers',
  (select prosrc ~ 'ff_rules_tenant\(v_ten\)' and prosrc ~* 'left join public\.ff_containers' and prosecdef and proconfig::text like '%search_path%'
     from pg_proc where oid = 'public.rks_mnr_boxes()'::regprocedure)
union all select 'no amount column returned',
  pg_get_function_result(to_regprocedure('public.rks_mnr_boxes()')) !~* '(expected|amount|currency|rate|sell|buy|profit)'
union all select 'no container has an FPOD date yet (nothing copied)',
  (select count(*) = 0 from public.ff_containers where fpod_in_on is not null or fpod_out_on is not null);
