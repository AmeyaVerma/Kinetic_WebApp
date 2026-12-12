-- 0521: every lifecycle date accepts past, today and future (Freight bookings, Import and Export).
-- Removes the three "date cannot be in the future" checks: ticking a step (tick_ff_step), saving a step's own date (save_ff_step),
-- and the per-container dates such as stuffed / sailed (set_ff_container_dates). Each function is rewritten from its live text with only that
-- check taken out; the migration stops if a check is not found, so nothing is half-applied.
begin;
do $$
declare d text; n text; fn text;
begin
  foreach fn in array array['tick_ff_step(uuid,uuid,date,text)', 'save_ff_step(uuid,text,date,text,integer,jsonb)', 'set_ff_container_dates(uuid,text,jsonb)'] loop
    d := pg_get_functiondef(('public.' || fn)::regprocedure);
    n := d;
    n := replace(n, E'  if v_date > v_today and st.code not in (''imp_pol_eta'', ''exp_etd_vessel'') then raise exception ''The date cannot be in the future.'' using errcode = ''check_violation''; end if;\n', '');
    n := replace(n, E'  if p_date is not null and p_date > v_today and p_code not in (''imp_pol_eta'', ''exp_etd_vessel'') then raise exception ''The date cannot be in the future.'' using errcode = ''check_violation''; end if;\n', '');
    n := replace(n, E'    if v_new is not null and v_new > v_today then raise exception ''A container date cannot be in the future.'' using errcode = ''check_violation''; end if;\n', '');
    if n = d or n ilike '%cannot be in the future%' then raise exception 'future check not removed from %', fn; end if;
    execute n;
  end loop;
end $$;
commit;
