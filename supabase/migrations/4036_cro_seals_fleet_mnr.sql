-- 4036 (Kin/Rks 070, full test of 28 Dec 2026): CRO, seals, fleet and repairs.
--   CRO: "no seals, no CRO" counts the containers of the CRO: fewer seals at the depot than containers still to be picked up is refused as well. A validity more than a year ahead is a wrong year.
--   Ports: one port counts once in Box balance, the forecast, Home's fleet by port, Command Centre and an empty move, whichever way its name is written, with or without its code (_kl_one_port).
--   TDR: a ship is listed by the day it really sailed (container dates), then shipped on board, then ETD.
--   Repairs: RKS dates not after today, a cost that can be real, and who pays before Settled. A Kinetic M&R job is not opened with a gate-in after today.
-- No record is changed. Every function starts from its text in the database. Undo: 4036_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4036) then raise exception '4036 has already been run. Nothing was changed.'; end if; end $g$;

-- containers of this booking and size that already left the depot took their seal with them; the others need one each
create function public._kl_seal_short(p_ten uuid, p_booking uuid, p_depot uuid, p_size text, p_boxes integer) returns text language sql stable security definer set search_path = '' as $f$
  select 'Only ' || s.seals || case when s.seals = 1 then ' seal' else ' seals' end || ' of ours at ' || d.name || ' for ' || n.need || case when n.need = 1 then ' container' else ' containers' end
         || '. The CRO cannot go out until M&R adds seals (Free days & M&R, Seals), or choose another depot.'
    from public._kl_seals(p_ten) s join public.empty_depots d on d.id = s.depot_id
    cross join lateral (select p_boxes - count(*)::int need from public.containers c where c.tenant_id = p_ten and (p_size is null or public.kl_size_group(c.size, c.container_type) = p_size) and (
           exists (select 1 from public.booking_containers x where x.booking_id = p_booking and x.container_id = c.id and x.picked_at is not null and coalesce(x.release_reason, '') not in ('swapped', 'unallocated'))
        or exists (select 1 from public.container_activity_marks m where m.booking_id = p_booking and m.key = 'gate_out' and m.completed_at is not null
                     and upper(regexp_replace(m.container_no, '\s', '', 'g')) = c.container_no))
         -- one that left another depot, on that depot's CRO, took no seal of this one
         and not exists (select 1 from public.booking_containers x join public.cro_documents k on k.id = x.cro_id where x.booking_id = p_booking and x.container_id = c.id and k.depot_id is not null and public._depot_now(k.depot_id) is distinct from public._depot_now(p_depot))) n
   where s.depot_id = public._depot_now(p_depot) and s.seals > 0 and s.seals < n.need $f$;
revoke all on function public._kl_seal_short(uuid, uuid, uuid, text, integer) from public, anon, authenticated;

-- the port key, and "Jebel Ali (AEJEA)" is "Jebel Ali" too
create function public._kl_one_port(p_port text) returns text language sql immutable set search_path = '' as $f$
  select case when k in ('NHAVA SHEVA', 'MUNDRA') then k else coalesce(nullif(regexp_replace(k, '\s*\([A-Z]{5}\)$', ''), ''), k) end from (select public._kl_port_key(p_port) k) x $f$;
revoke all on function public._kl_one_port(text) from public, anon, authenticated;

do $x$ declare r record; d text; prev text := ''; n int; begin
  for r in select * from (values
    (1, 'public.tg_kl_seal_gate_cro()', 1, '    v := public._kl_seal_problem(new.tenant_id, coalesce(new.depot_id, (select b.depot_id from public.bookings b where b.id = new.booking_id)));',
      $r$    if tg_op = 'INSERT' and new.valid_until > public.kl_local_date(now()) + 366 then raise exception 'The CRO would be valid till %. Check the year.', to_char(new.valid_until, 'DD/MM/YYYY') using errcode = 'check_violation'; end if; -- 4036
    v := public._kl_seal_problem(new.tenant_id, coalesce(new.depot_id, (select b.depot_id from public.bookings b where b.id = new.booking_id)));
    v := coalesce(v, public._kl_seal_short(new.tenant_id, new.booking_id, coalesce(new.depot_id, (select b.depot_id from public.bookings b where b.id = new.booking_id)), new.size_group, new.qty)); -- 4036$r$),
    (1, 'public.tg_kl_seal_gate_cro()', 1, 'select public._kl_seal_problem(new.tenant_id, b.depot_id) into v', $r$select coalesce(public._kl_seal_problem(new.tenant_id, b.depot_id), public._kl_seal_short(new.tenant_id, b.id, b.depot_id, null, coalesce(
             (select sum(c.qty)::int from public.cro_documents c where c.booking_id = b.id and c.status = 'Issued' and c.voided_at is null), nullif(b.container_qty, 0), nullif(substring(coalesce(b.number_of_containers, '') from '\d+'), '')::int, 0))) into v$r$),
    (2, 'public.kl_box_balance(integer)', 1, 'select public.kl_box_port(c) p,', 'select public._kl_one_port(public.kl_box_port(c)) p,'),
    (2, 'public.kl_box_balance(integer)', 1, 'coalesce(nullif(trim(bk.pod), ''''), b.p)', 'coalesce(public._kl_one_port(bk.pod), b.p)'),
    (2, 'public.kl_box_balance(integer)', 1, 'select m.to_port, b.sg', 'select public._kl_one_port(m.to_port), b.sg'),
    (2, 'public.kl_box_balance(integer)', 1, 'coalesce(nullif(trim(l.port), ''''), b.p)', 'coalesce(public._kl_one_port(l.port), b.p)'),
    (2, 'public.kl_box_balance(integer)', 1, 'coalesce(nullif(trim(bk.pol), ''''), ''—'')', 'coalesce(public._kl_one_port(bk.pol), ''—'')'),
    (3, 'public.kl_box_forecast(integer)', 1, 'public.kl_box_port(c) p,', 'public._kl_one_port(public.kl_box_port(c)) p,'),
    (3, 'public.kl_box_forecast(integer)', 1, 'coalesce(nullif(trim(bk.pod), ''''), b.p)', 'coalesce(public._kl_one_port(bk.pod), b.p)'),
    (3, 'public.kl_box_forecast(integer)', 1, 'select m.to_port, b.sg', 'select public._kl_one_port(m.to_port), b.sg'),
    (3, 'public.kl_box_forecast(integer)', 1, 'select m.from_port, b.sg', 'select public._kl_one_port(m.from_port), b.sg'),
    (3, 'public.kl_box_forecast(integer)', 2, 'coalesce(nullif(trim(l.port), ''''), b.p)', 'coalesce(public._kl_one_port(l.port), b.p)'),
    (3, 'public.kl_box_forecast(integer)', 1, 'coalesce(nullif(trim(bk.pol), ''''), ''—'')', 'coalesce(public._kl_one_port(bk.pol), ''—'')'),
    (4, 'public.kl_home_fleet(integer)', 1, 'select public.kl_box_port(c) p,', 'select public._kl_one_port(public.kl_box_port(c)) p,'),
    (4, 'public.kl_home_fleet(integer)', 1, 'coalesce(nullif(trim(bk.pol), ''''), ''—'')', 'coalesce(public._kl_one_port(bk.pol), ''—'')'),
    (5, 'public._kl_mng_gaps(uuid,date)', 1, 'select upper(q.p) port,', 'select public._kl_one_port(q.p) port,'),
    (6, 'public.kl_empty_move_create(text,text,text[],text,text,text,date,date,numeric,text,numeric,numeric,text)', 1, 'if lower(public.kl_box_port(c)) <> lower(trim(p_from)) then', 'if public._kl_one_port(public.kl_box_port(c)) <> public._kl_one_port(p_from) then'),
    (6, 'public.kl_empty_move_create(text,text,text[],text,text,text,date,date,numeric,text,numeric,numeric,text)', 1, 'if lower(trim(p_from)) = lower(trim(p_to)) then', 'if public._kl_one_port(p_from) = public._kl_one_port(p_to) then'),
    (7, 'public._kl_tdr_rows(uuid,date,jsonb)', 1, 'btrim(x.pod) pd, coalesce(x.shipped_on_board, public.kl_local_date(x.etd)) d,', 'btrim(x.pod) pd, v.d,'),
    (7, 'public._kl_tdr_rows(uuid,date,jsonb)', 1, 'upper(regexp_replace(btrim(coalesce(x.pol, '''')), ''\s+'', '' '', ''g'')) c) k', 'upper(regexp_replace(btrim(coalesce(x.pol, '''')), ''\s+'', '' '', ''g'')) c) k
       cross join lateral (select coalesce((select min(public.kl_local_date(m.completed_at)) from public.container_activity_marks m where m.booking_id = x.id and m.key = ''vessel_sailed'' and m.completed_at is not null), x.shipped_on_board, public.kl_local_date(x.etd)) d) v -- 4036'),
    (7, 'public._kl_tdr_rows(uuid,date,jsonb)', 1, 'and coalesce(x.shipped_on_board, public.kl_local_date(x.etd)) between', 'and v.d between'),
    (8, 'public.set_ff_container_repair(uuid,uuid,jsonb)', 1, 'if v_cost < 0 or v_cost >= 1e12 then raise exception ''The damage cost must be 0 or more.'' using errcode = ''invalid_parameter_value''; end if;',
      'if v_cost < 0 then raise exception ''The damage cost must be 0 or more.'' using errcode = ''invalid_parameter_value''; end if;
    if v_cost > 10000000 then raise exception ''The damage cost is above 1 crore. Check the amount.'' using errcode = ''invalid_parameter_value''; end if; -- 4036'),
    (8, 'public.set_ff_container_repair(uuid,uuid,jsonb)', 1, '  if p_patch ? ''currency'' then',
      '  foreach k in array array[''repaired_on'', ''invoice_date''] loop -- 4036
    if nullif(p_patch ->> k, '''')::date > (now() at time zone ''Asia/Kolkata'')::date then
      raise exception ''%'', case k when ''repaired_on'' then ''The repaired date is after today. Check the date.'' else ''The invoice date is after today. Check the date.'' end using errcode = ''invalid_parameter_value''; end if;
  end loop;
  if p_patch ? ''currency'' then'),
    (8, 'public.set_ff_container_repair(uuid,uuid,jsonb)', 1, '    raise exception ''Enter the repair invoice number and the cost first. A repair is settled against its invoice.'' using errcode = ''restrict_violation'';
  end if;', '    raise exception ''Enter the repair invoice number and the cost first. A repair is settled against its invoice.'' using errcode = ''restrict_violation'';
  end if;
  if (p_patch ? ''status'' or p_patch ? ''charge_to'') and exists (select 1 from public.ff_container_repairs r where r.container_id = p_container and r.status = ''settled'' and r.charge_to is null) then -- 4036
    raise exception ''Choose who pays first. A settled repair was paid by the customer or by our company.'' using errcode = ''restrict_violation'';
  end if;'),
    (9, 'public.kl_mnr_open(uuid,text,uuid,text,text,timestamptz,text,uuid,text)', 1, '  if p_charge_to not in (''customer'',''agent'',''kinetic'') then', '  if public.kl_local_date(p_gate_in) > public.kl_local_date(now()) then raise exception ''The gate-in date is after today. Check the date.'' using errcode = ''check_violation''; end if; -- 4036
  if p_charge_to not in (''customer'',''agent'',''kinetic'') then'),
    (10, 'public.guard_booking_container_numbers()', 1, 'is not in the fleet. Add it to the fleet first.', 'is not in the fleet. Ask an Admin to add it (Fleet, Add boxes).')
  ) z(o, sig, times, a, b) order by o, sig loop
    if r.sig <> prev then -- all changes of one function together
      if prev <> '' then execute d; end if;
      d := pg_get_functiondef(r.sig::regprocedure); prev := r.sig;
      insert into public._functions_before (migration, signature, body) values (4036, r.sig, d);
    end if;
    n := (length(d) - length(replace(d, r.a, ''))) / length(r.a);
    if n <> r.times then raise exception '4036: % has changed near: %', r.sig, left(r.a, 60); end if;
    d := replace(d, r.a, r.b);
  end loop;
  execute d;
end $x$;
insert into public._functions_before (migration, signature, body) values (4036, '(done)', 'select 1');
notify pgrst, 'reload schema';
