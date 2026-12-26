-- A second run stops here and changes nothing; 3753_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3753 and signature = '(done)') then raise exception '3753 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3753 (last check, 26 Dec): the agent's account holds every House BL and every booking.
--  1. A charge or a commission "per BL" was counted once for a booking. It is counted for each House BL, by the same count as the local invoice (_lc_facts).
--     Once one of them is issued only the issued ones count: a draft that is left over is not a BL the agent works for.
--  2. A booking closed with "everything is paid and settled" when ANY settled statement of that agent and month existed, also when the booking was on none and the agent still held our freight.
--     Now the booking must be on a settled statement, of every outside agent it has, unless that agent has nothing to settle on it. A booking that came after the month was settled waits for the
--     next statement, which takes it along (_kl_soa_takes). An Admin's tick of the step "Agent SOA for the month" passes it, as before.
--     When the month is over an agent with nothing to settle on the booking does not hold it: a statement without lines cannot be sent, so his month could never be settled.
--     That step is an Admin's, as the page shows it: the database now refuses it to others, because the tick lets a booking close.
--  3. A booking with several House BLs is not "BL released" for closing before the last one is.
--  4. An agreement sent by a page from before the update has no direction on its charges, and the name of a signed file that is no longer kept there: it is refused with "Reload the page" instead
--     of being saved as Import, and without the name, in silence.
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

create or replace function public._kl_soa_bls(p_booking uuid) returns int language sql stable security definer set search_path to 'public' as $$
  select greatest(coalesce((select case when h.n = 0 then f.bls else greatest(h.n, (select count(*)::int from regexp_split_to_table(coalesce(b.hbl_no, ''), '[,;&\n]+') x where btrim(x) <> '')) end
    from public.bookings b cross join lateral public._lc_facts(b.tenant_id, null, b.id) f
    cross join lateral (select count(*)::int n from public.bls l where l.booking_id = b.id and l.role = 'House' and l.status in ('Issued', 'Released')) h where b.id = p_booking), 1), 1) $$;
-- does this agent's statement get a line from this booking? The same questions as kl_settlement_build asks: his end, freight he collects, his agreement, handling, commission
create or replace function public._kl_soa_owes(p_booking uuid, p_agent uuid) returns boolean language plpgsql stable security definer set search_path to 'public' as $$
declare k record; a public.kl_agency_agreements%rowtype; v_ten uuid; v_none boolean := true;
begin
  select tenant_id into v_ten from public.bookings where id = p_booking;
  for k in select x.* from public._kl_soa_bookings(v_ten, p_agent) x where x.id = p_booking loop
    v_none := false;
    if (k.at_end = case when k.side = 'Import' then 'POL' else 'POD' end and (k.terms is null or k.terms = case when k.side = 'Import' then 'Prepaid' else 'Collect' end)) then return true; end if;
    select g.* into a from public.kl_agency_agreements g where g.id = public.kl_agreement_on(p_agent, k.port, k.day);
    if a.id is null then return true; end if;
    if exists (select 1 from public.kl_agency_agreement_charges c where c.agreement_id = a.id and c.direction = case when k.at_end = 'POL' then 'Import' else 'Export' end and not (c.collected_by = 'kinetic' and c.kinetic_share_pct = 100)) then return true; end if;
    if a.own_handling_per_box > 0 and k.canvassed is distinct from p_agent then return true; end if;
    if a.commission_basis is not null and (k.canvassed = p_agent or a.commission_scope = 'all_port_bookings') then return true; end if;
  end loop;
  return v_none; -- his bookings no longer hold it: not for us to say that nothing is owed
end $$;
revoke all on function public._kl_soa_bls(uuid), public._kl_soa_owes(uuid, uuid) from public, anon, authenticated;
grant execute on function public._kl_soa_bls(uuid), public._kl_soa_owes(uuid, uuid) to service_role;

select pg_temp.swaps(3753, 'public.kl_settlement_build(uuid)',
  'v_us numeric; v_port numeric;', 'v_us numeric; v_port numeric; v_bls int;',
  $a$    select * into v_n from public._kl_soa_boxes(b.id);
    select * into v_of$a$, $b$    select * into v_n from public._kl_soa_boxes(b.id); v_bls := public._kl_soa_bls(b.id);
    select * into v_of$b$,
  'coalesce(c.rate_bl, 0) end;', 'coalesce(c.rate_bl, 0) * v_bls end;',
  $a$to_char(v_amt, 'FM999,999,990.00')) else '' end;
        v_us$a$, $b$to_char(v_amt, 'FM999,999,990.00')) else '' end || case when v_bls > 1 and c.rate_bl > 0 and v_amt is not null then format(', %s BLs', v_bls) else '' end;
        v_us$b$,
  $a$      select * into v_n from public._kl_soa_boxes(b.id);
      v_rate$a$, $b$      select * into v_n from public._kl_soa_boxes(b.id); v_bls := public._kl_soa_bls(b.id);
      v_rate$b$,
  $a$when a.commission_basis = 'per_bl' then a.commission_value when$a$, $b$when a.commission_basis = 'per_bl' then a.commission_value * v_bls when$b$,
  $a$format('Commission %s %s per BL', a.currency, a.commission_value)$a$, $b$format('Commission %s %s per BL', a.currency, a.commission_value) || case when v_bls > 1 then format(', %s BLs', v_bls) else '' end$b$);

select pg_temp.swaps(3753, 'public._kl_close_state(uuid)',
  $a$  select e.a into v_agent from (values (public.try_uuid(b.origin_agent_id), b.pol), (coalesce(b.pod_agent_id, public.try_uuid(b.destination_agent_id)), b.pod)) e(a, port)
   where e.a is not null and not public._kl_we_are_agent_on(b.tenant_id, e.port, coalesce(b.booking_date, b.created_at::date))
   order by exists (select 1 from public.kl_settlements s where s.agent_id = e.a and s.status = 'settled' and (s.month = v_month or exists (select 1 from public.kl_settlement_lines l where l.settlement_id = s.id and l.booking_id = p_booking and not l.removed))) limit 1;
  if v_agent is not null and not exists (select 1 from public.booking_milestones z where z.booking_id = p_booking and z.key = 'lc_agent_soa' and z.completed_at is not null)
     and not exists (select 1 from public.kl_settlements s where s.agent_id = v_agent and s.status = 'settled' and (s.month = v_month or exists (select 1 from public.kl_settlement_lines l where l.settlement_id = s.id and l.booking_id = p_booking and not l.removed))) then
    blockers := blockers || ('the agent''s account for ' || to_char(v_month, 'FMMonth YYYY') || ' is not settled');
  end if;$a$,
  $b$  -- 3753: every outside agent of the booking. On a settled statement (a line an Admin took off was looked at too), or nothing to settle with him
  if not exists (select 1 from public.booking_milestones z where z.booking_id = p_booking and z.key = 'lc_agent_soa' and z.completed_at is not null) then
    for k in select e.a, bool_or(exists (select 1 from public.kl_settlements s where s.agent_id = e.a and s.month = v_month and s.status = 'settled')) month_done
               from (values (public.try_uuid(b.origin_agent_id), b.pol), (coalesce(b.pod_agent_id, public.try_uuid(b.destination_agent_id)), b.pod)) e(a, port)
              where e.a is not null and not public._kl_we_are_agent_on(b.tenant_id, e.port, coalesce(b.booking_date, b.created_at::date))
                and not exists (select 1 from public.kl_settlements s join public.kl_settlement_lines l on l.settlement_id = s.id where s.agent_id = e.a and s.status = 'settled' and l.booking_id = p_booking)
              group by e.a order by 2, 1 loop
      continue when (k.month_done or v_month + interval '1 month' <= public.kl_local_date(now())) and not public._kl_soa_owes(p_booking, k.a);
      v := case when k.month_done then 'the agent''s account for ' || to_char(v_month, 'FMMonth YYYY') || ' was settled without this booking, so it goes on his next statement' else 'the agent''s account for ' || to_char(v_month, 'FMMonth YYYY') || ' is not settled' end;
      if not v = any (blockers) then blockers := blockers || v; end if;
    end loop;
  end if;$b$,
  'm int; v_agent uuid; v_month date;', 'm int; v_month date;',
  $a$  if not exists (select 1 from public.bls l where l.booking_id = p_booking and l.role = 'House' and l.status <> 'Cancelled' and (l.status = 'Released' or l.lifecycle = 'Released' or l.status = 'Issued' and l.bl_type in ('Surrender', 'Seaway', 'Express', 'RFS')))
$a$, $b$  if not coalesce((select bool_and(l.status = 'Released' or coalesce(l.lifecycle, '') = 'Released' or l.status = 'Issued' and l.bl_type in ('Surrender', 'Seaway', 'Express', 'RFS')) from public.bls l where l.booking_id = p_booking and l.role = 'House' and l.status <> 'Cancelled'), false)
$b$);

select pg_temp.swaps(3753, 'public.guard_kl_step_date()',
  $a$'Only an Admin closes or reopens a booking.' using errcode = '42501'; end if;$a$, $b$'Only an Admin closes or reopens a booking.' using errcode = '42501'; end if;
  if (tg_op <> 'INSERT' and old.key = 'lc_agent_soa' or tg_op <> 'DELETE' and new.key = 'lc_agent_soa') and auth.uid() is not null and not public.is_admin() then raise exception 'Only an Admin ticks the Agent SOA of a booking.' using errcode = '42501'; end if; -- 3753$b$);

select pg_temp.swaps(3753, 'public.kl_agreement_save(jsonb)',
  $a$  perform public._kl_own_port_check(v_ten,$a$, $b$  if exists (select 1 from jsonb_array_elements(case jsonb_typeof(p -> 'charges') when 'array' then p -> 'charges' else '[]' end) c where btrim(coalesce(c ->> 'charge_name', '')) <> '' and coalesce(c ->> 'direction', '') = '')
     or btrim(coalesce(p ->> 'signed_copy_name', '')) <> '' then -- 3753
    raise exception 'This page is from before the update: a charge now says Import or Export, and the signed agreement is uploaded as a file. Reload the page and type it again. Nothing was saved.' using errcode = 'restrict_violation'; end if;
  perform public._kl_own_port_check(v_ten,$b$);

insert into public._functions_before (migration, signature, body) values (3753, '(done)', 'select 1');
notify pgrst, 'reload schema';
