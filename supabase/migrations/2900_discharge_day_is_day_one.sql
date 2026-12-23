/* Siddharth, 23 Dec ("Count discharge day"): the discharge day is free day 1, as in the arrival notice and the customer portal. Last free day = discharge + free days - 1. */
do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public._detention_rows(uuid,boolean)'::regprocedure);
  n := replace(d, 'coalesce(b.ret, (select d from today)) - b.dis end used', 'coalesce(b.ret, (select d from today)) - b.dis + 1 end used');
  if n = d then raise exception 'rows: used not matched'; end if;
  d := n; n := replace(d, 'else c.dis + c.free_days end', 'else c.dis + c.free_days - 1 end');
  if n = d then raise exception 'rows: end not matched'; end if;
  execute n;
  d := pg_get_functiondef('public.ff_free_days(uuid)'::regprocedure);
  n := replace(d, 'v_used := coalesce(v_end, v_today) - v_start;', 'v_used := coalesce(v_end, v_today) - v_start + 1;');
  if n = d then raise exception 'ff: used not matched'; end if;
  d := n; n := replace(d, '''ends_on'', v_start + s.free_days)', '''ends_on'', v_start + s.free_days - 1)');
  if n = d then raise exception 'ff: end not matched'; end if;
  execute n;
end $m$;
do $t$
declare t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; r record; v_id uuid; j jsonb; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  begin
    if exists (select 1 from public._detention_rows(t, true) where discharged_on is not null and free_days is not null and (free_ends_on <> discharged_on + free_days - 1 or days_used <> coalesce(returned_on, v_today) - discharged_on + 1
         or days_left <> free_ends_on - coalesce(returned_on, v_today) or over_days <> greatest(0, coalesce(returned_on, v_today) - free_ends_on))) then raise exception 'F1'; end if;
    select id into v_id from public.ff_shipments where tenant_id = t and ref = 'RKSF2627000009';
    select * into r from public._detention_rows(t, false) where ref = 'RKSF2627000009' limit 1;
    if r.free_ends_on <> date '2026-12-25' then raise exception 'F2 %', r.free_ends_on; end if;
    if (select min(free_ends_on) from public._detention_rows(t, false) where ref = 'RKSF2627000014') <> date '2026-12-29' then raise exception 'F3'; end if;
    update public.profiles set active_tenant_id = t where id = sid;
    perform set_config('request.jwt.claims', json_build_object('sub', sid, 'role', 'authenticated')::text, true);
    j := public.ff_free_days(v_id);
    if (j ->> 'ends_on')::date <> r.free_ends_on or (j ->> 'left')::int <> r.days_left then raise exception 'F4 %', j; end if;
    raise exception 'TESTS_OK';
  exception when others then
    if sqlerrm <> 'TESTS_OK' then raise; end if;
  end;
end $t$;
