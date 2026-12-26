-- undo 3541: the earlier functions; added columns and the payments table stay (nothing is deleted)
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists kl_settlements_audit on public.kl_settlements;
drop trigger if exists kl_settlement_payments_audit on public.kl_settlement_payments;
drop trigger if exists kl_settlement_lines_audit on public.kl_settlement_lines;
drop trigger if exists kl_settlement_line_shares on public.kl_settlement_lines;
drop function if exists public.tg_kl_settlement_line_shares();
drop function if exists public.kl_settlement_list();
do $$ declare d text; begin
  select pg_get_functiondef('public.kl_settlement_open(uuid, date)'::regprocedure) into d;
  execute replace(d, '  if v_m is null or v_m > (now() at time zone ''Asia/Kolkata'')::date then raise exception ''That month has not started yet.''; end if;' || chr(10), '');
  select pg_get_functiondef('public.kl_settlement_accept_dispute(uuid, numeric, numeric, numeric, text)'::regprocedure) into d;
  execute replace(replace(d, '  if p_collected < 0 or p_kinetic < 0 or p_agent < 0 then raise exception ''An amount cannot be below zero. Use the other column instead.''; end if;' || chr(10), ''),
    '  if p_kinetic > p_collected then raise exception ''Our share is more than what the agent collected.''; end if;' || chr(10), '');
end $$;
CREATE OR REPLACE FUNCTION public.kl_settlement_build(p_settlement uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ten uuid := public.kl_agency_admin(); s record; b record; a record; c record; v_before int; v_after int;
        v_from date; v_to date; v_amt numeric; v_of record; v_n record; v_coll numeric; v_flag boolean; v_what text;
begin
  select id, agent_id, month, currency, status into s from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if s.status <> 'draft' then raise exception 'Only a draft statement can be built.'; end if;
  v_from := s.month; v_to := (s.month + interval '1 month - 1 day')::date;
  select count(*) into v_before from public.kl_settlement_lines where settlement_id = s.id;

  -- commission
  for b in
    select x.id, x.booking_ref, x.pol, x.pod, x.etd::date as etd, x.direction, x.canvassed_by_agent_id from public.bookings x
     where x.tenant_id = v_ten and x.module = 'nvocc' and not x.cancelled and not coalesce(x.voided, false)
       and x.etd::date between v_from and v_to
       and (x.canvassed_by_agent_id = s.agent_id
            or exists (select 1 from public.kl_agency_agreements g where g.tenant_id = v_ten and g.agent_id = s.agent_id and g.status = 'active'
                        and g.commission_scope = 'all_port_bookings' and lower(trim(g.port)) in (lower(trim(coalesce(x.pol, ''))), lower(trim(coalesce(x.pod, ''))))
                        and g.valid_from <= x.etd::date and (g.valid_to is null or g.valid_to >= x.etd::date)))
  loop
    select g.id, g.port, g.commission_basis, g.commission_value, g.commission_scope into a from public.kl_agency_agreements g
     where g.id = coalesce(public.kl_agreement_on(s.agent_id, b.pol, b.etd), public.kl_agreement_on(s.agent_id, b.pod, b.etd));
    if a.id is null or a.commission_basis is null or (b.canvassed_by_agent_id is distinct from s.agent_id and a.commission_scope <> 'all_port_bookings') then
      continue when b.canvassed_by_agent_id is distinct from s.agent_id;
      perform public.kl_settlement_post(s.id, b.id, 'commission', coalesce(b.direction, 'Export'), 'Agency commission: no agreement or no commission terms', null, null, null, 'commission:' || b.id, true);
      continue;
    end if;
    v_flag := false;
    if a.commission_basis = 'pct_ocean_freight' then
      select * into v_of from public.kl_booking_ocean_freight(b.id);
      if v_of.amount is null or v_of.currency <> s.currency then
        v_amt := null; v_flag := true; v_what := format('Agency commission %s%% of ocean freight (no ocean freight in %s on the booking)', a.commission_value, s.currency);
      else
        v_amt := round(v_of.amount * a.commission_value / 100, 2); v_what := format('Agency commission %s%% of %s %s', a.commission_value, s.currency, to_char(v_of.amount, 'FM999,999,990.00'));
      end if;
    elsif a.commission_basis = 'per_box' then
      select * into v_n from public.kl_booking_box_counts(b.id);
      v_amt := (v_n.n20 + v_n.n40) * a.commission_value; v_what := format('Agency commission %s × %s %s per box', v_n.n20 + v_n.n40, s.currency, a.commission_value);
      if v_n.n20 + v_n.n40 = 0 then v_amt := null; v_flag := true; end if;
    else
      v_amt := a.commission_value; v_what := format('Agency commission %s %s per BL', s.currency, a.commission_value);
    end if;
    perform public.kl_settlement_post(s.id, b.id, 'commission', coalesce(b.direction, 'Export'), v_what, null, null, v_amt, 'commission:' || b.id, v_flag);
  end loop;

  -- the agent's POD: freight collect, local charges, handling
  for b in
    select x.id, x.booking_ref, x.pod, coalesce(x.eta, x.etd)::date as d, x.freight_terms, x.canvassed_by_agent_id from public.bookings x
     where x.tenant_id = v_ten and x.module = 'nvocc' and not x.cancelled and not coalesce(x.voided, false)
       and x.pod_agent_id = s.agent_id and coalesce(x.eta, x.etd)::date between v_from and v_to
  loop
    a := null;
    select g.id, g.own_handling_per_box into a from public.kl_agency_agreements g where g.id = public.kl_agreement_on(s.agent_id, b.pod, b.d);
    select * into v_n from public.kl_booking_box_counts(b.id);

    if b.freight_terms = 'Collect' then
      select * into v_of from public.kl_booking_ocean_freight(b.id);
      if v_of.amount is null or v_of.currency <> s.currency then
        perform public.kl_settlement_post(s.id, b.id, 'freight_collect', 'Import', 'Freight collect (no ocean freight in ' || s.currency || ' on the booking)', null, null, null, 'freight:' || b.id, true);
      else
        perform public.kl_settlement_post(s.id, b.id, 'freight_collect', 'Import', format('Freight collect %s %s', s.currency, to_char(v_of.amount, 'FM999,999,990.00')),
                                          v_of.amount, v_of.amount, null, 'freight:' || b.id, false);
      end if;
    end if;

    if a.id is null then
      perform public.kl_settlement_post(s.id, b.id, 'local_charge', 'Import', 'Local charges at ' || coalesce(b.pod, 'the port') || ': no agreement on this date', null, null, null, 'local:' || b.id, true);
    else
      for c in select ch.id, ch.charge_name, ch.rate_20, ch.rate_40, ch.rate_text, ch.currency, ch.collected_by, ch.kinetic_share_pct
                 from public.kl_agency_agreement_charges ch where ch.agreement_id = a.id order by ch.sort loop
        continue when (c.collected_by = 'agent' and c.kinetic_share_pct = 0) or (c.collected_by = 'kinetic' and c.kinetic_share_pct = 100);
        v_coll := case when c.rate_text is null and (v_n.n20 = 0 or c.rate_20 is not null) and (v_n.n40 = 0 or c.rate_40 is not null)
                       then coalesce(c.rate_20, 0) * v_n.n20 + coalesce(c.rate_40, 0) * v_n.n40 end;
        v_flag := v_coll is null or c.currency <> s.currency or v_n.n20 + v_n.n40 = 0;
        if c.collected_by = 'agent' then
          v_what := format('%s share %s%% of %s %s', c.charge_name, c.kinetic_share_pct, c.currency, coalesce(to_char(v_coll, 'FM999,999,990.00'), coalesce(c.rate_text, 'no rate')));
          perform public.kl_settlement_post(s.id, b.id, 'local_charge', 'Import', v_what,
            case when v_flag then null else v_coll end, case when v_flag then null else round(v_coll * c.kinetic_share_pct / 100, 2) end, null,
            'local:' || b.id || ':' || c.id, v_flag);
        else
          v_what := format('%s agent share %s%% of %s %s', c.charge_name, 100 - c.kinetic_share_pct, c.currency, coalesce(to_char(v_coll, 'FM999,999,990.00'), coalesce(c.rate_text, 'no rate')));
          perform public.kl_settlement_post(s.id, b.id, 'local_charge', 'Import', v_what, null, null,
            case when v_flag then null else round(v_coll * (100 - c.kinetic_share_pct) / 100, 2) end, 'local:' || b.id || ':' || c.id, v_flag);
        end if;
      end loop;
      if a.own_handling_per_box is not null and b.canvassed_by_agent_id is distinct from s.agent_id and v_n.n20 + v_n.n40 > 0 then
        perform public.kl_settlement_post(s.id, b.id, 'handling', 'Import', format('Handling commission %s × %s %s', v_n.n20 + v_n.n40, s.currency, a.own_handling_per_box),
                                          null, null, (v_n.n20 + v_n.n40) * a.own_handling_per_box, 'handling:' || b.id, false);
      end if;
    end if;
  end loop;

  select count(*) into v_after from public.kl_settlement_lines where settlement_id = s.id;
  return v_after - v_before;
end $function$
;
CREATE OR REPLACE FUNCTION public.kl_settlement_set_line(p_line uuid, p_collected numeric, p_kinetic numeric, p_agent numeric, p_removed boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ten uuid := public.kl_agency_admin(); v_status text;
begin
  select s.status into v_status from public.kl_settlement_lines l join public.kl_settlements s on s.id = l.settlement_id
   where l.id = p_line and l.tenant_id = v_ten for update of l;
  if not found then raise exception 'Line not found.'; end if;
  if v_status <> 'draft' then raise exception 'Lines can only change while the statement is a draft (or by accepting a dispute).'; end if;
  if not coalesce(p_removed, false) and coalesce(p_collected, p_kinetic, p_agent) is null then raise exception 'Type at least one amount, or take the line off.'; end if;
  update public.kl_settlement_lines set agent_collected = p_collected, kinetic_due = p_kinetic, agent_due = p_agent,
         flagged_no_rate = false, removed = coalesce(p_removed, false)
   where id = p_line;
end $function$
;
CREATE OR REPLACE FUNCTION public.kl_settlement_send(p_settlement uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ten uuid := public.kl_agency_admin(); v_status text;
begin
  select status into v_status from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if v_status <> 'draft' then raise exception 'This statement has already been sent.'; end if;
  if exists (select 1 from public.kl_settlement_lines where settlement_id = p_settlement and not removed and flagged_no_rate) then
    raise exception 'Price or take off the red lines (no agreement or no rate) before sending.';
  end if;
  if not exists (select 1 from public.kl_settlement_lines where settlement_id = p_settlement and not removed) then raise exception 'The statement has no lines.'; end if;
  update public.kl_settlements set status = 'sent', sent_at = now(), sent_by = auth.uid() where id = p_settlement;
end $function$
;
CREATE OR REPLACE FUNCTION public.kl_settlement_finalise(p_settlement uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ten uuid := public.kl_agency_admin(); v_status text;
begin
  select status into v_status from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if v_status <> 'sent' then raise exception 'Send the statement to the agent before finalising it.'; end if;
  if exists (select 1 from public.kl_settlement_lines where settlement_id = p_settlement and not removed and agent_says = 'disputed') then
    raise exception 'Settle the disputed lines first: reply until the agent agrees, or accept and re-issue.';
  end if;
  update public.kl_settlements set status = 'finalised', finalised_at = now(), finalised_by = auth.uid() where id = p_settlement;
end $function$
;
CREATE OR REPLACE FUNCTION public.kl_settlement_record_payment(p_settlement uuid, p_amount numeric, p_on date, p_ref text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ten uuid := public.kl_agency_admin(); v_status text;
begin
  select status into v_status from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if v_status <> 'finalised' then raise exception 'Finalise the statement before recording the payment.'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Type the amount paid.'; end if;
  if p_on is null then raise exception 'Type the date of the payment.'; end if;
  update public.kl_settlements set status = 'settled', settled_at = now(), paid_amount = p_amount, paid_on = p_on, paid_ref = nullif(trim(p_ref), '')
   where id = p_settlement;
end $function$
;
CREATE OR REPLACE FUNCTION public.kl_settlement_list()
 RETURNS TABLE(id uuid, agent_id uuid, agent_name text, month date, ref text, currency text, status text, kinetic_due numeric, agent_due numeric, net numeric, lines integer, flagged integer, disputed integer, paid_amount numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ten uuid := public.kl_agency_admin();
begin
  return query
  select s.id, s.agent_id, a.name, s.month, s.ref, s.currency, s.status, t.kinetic_due, t.agent_due, t.net, t.lines, t.flagged, t.disputed, s.paid_amount
    from public.kl_settlements s join public.agents a on a.id = s.agent_id
    cross join lateral public.kl_settlement_totals(s.id) t
   where s.tenant_id = v_ten
   order by s.month desc, a.name;
end $function$
;
CREATE OR REPLACE FUNCTION public.kl_agents_overview()
 RETURNS TABLE(agent_id uuid, kl_role text, ports text[], agreement_ref text, agreement_status text, agreement_ends date, portal_users integer, boxes_at_port integer, open_soa numeric, open_soa_currency text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ten uuid := public.auth_tenant_id(); v_admin boolean := public.kl_sees_profit();
begin
  if not public.kl_tenant(v_ten) then raise exception 'This is a Kinetic feature.' using errcode = '42501'; end if;
  if not (v_admin or public.can_read_nvocc() or public.can('agents.list.view')) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query
  select a.id, a.kl_role, a.ports_covered,
         g.ref, case when g.id is null then null when g.status = 'active' and g.valid_to < current_date then 'expired' else g.status end, g.valid_to,
         (select count(*)::int from public.portal_accounts p where p.agent_id = a.id and p.tenant_id = v_ten),
         (select count(*)::int from public.containers c
           where c.tenant_id = v_ten and lower(trim(coalesce(nullif(c.current_port, ''), c.port, ''))) = any (select lower(trim(x)) from unnest(a.ports_covered) x)),
         case when v_admin then (select sum(t.net) from public.kl_settlements s cross join lateral public.kl_settlement_totals(s.id) t
                                  where s.agent_id = a.id and s.tenant_id = v_ten and s.status <> 'settled') end,
         case when v_admin then (select min(s.currency) from public.kl_settlements s where s.agent_id = a.id and s.tenant_id = v_ten and s.status <> 'settled') end
    from public.agents a
    left join lateral (select g2.id, g2.ref, g2.status, g2.valid_to from public.kl_agency_agreements g2
                        where g2.agent_id = a.id and g2.tenant_id = v_ten
                        order by (g2.status = 'active' and g2.valid_from <= current_date and (g2.valid_to is null or g2.valid_to >= current_date)) desc,
                                 (g2.status = 'draft') desc, g2.valid_from desc limit 1) g on true
   where a.tenant_id = v_ten;
end $function$
;
CREATE OR REPLACE FUNCTION public.kl_settlement_add_line(p_settlement uuid, p_booking uuid, p_kind text, p_side text, p_what text, p_collected numeric, p_kinetic numeric, p_agent numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ten uuid := public.kl_agency_admin(); s record; v_id uuid; v_pct numeric; v_pod text; v_d date;
begin
  select id, agent_id, status, month into s from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if s.status <> 'draft' then raise exception 'Lines can only be added to a draft. A correction after it is finalised goes into next month.'; end if;
  if coalesce(trim(p_what), '') = '' then raise exception 'Say what the line is for.'; end if;
  if p_kind not in ('dnd_share', 'manual') then raise exception 'Only detention shares and manual lines are typed.'; end if;
  if p_booking is not null and not exists (select 1 from public.bookings where id = p_booking and tenant_id = v_ten) then raise exception 'Booking not found.'; end if;
  if p_kind = 'dnd_share' and p_kinetic is null and p_collected is not null then
    select pod, coalesce(eta, etd)::date into v_pod, v_d from public.bookings where id = p_booking;
    select dnd_kinetic_share_pct into v_pct from public.kl_agency_agreements
     where id = public.kl_agreement_on(s.agent_id, v_pod, coalesce(v_d, s.month));
    if v_pct is null then raise exception 'No D&D share on the agreement for this booking: type Kinetic''s due.'; end if;
    p_kinetic := round(p_collected * v_pct / 100, 2);
  end if;
  if coalesce(p_collected, p_kinetic, p_agent) is null then raise exception 'Type at least one amount.'; end if;
  insert into public.kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, what, agent_collected, kinetic_due, agent_due)
  values (v_ten, s.id, p_booking, p_kind, coalesce(p_side, 'Import'), trim(p_what), p_collected, p_kinetic, p_agent) returning id into v_id;
  return v_id;
end $function$
;
revoke all on function public.kl_settlement_list() from public, anon;
grant execute on function public.kl_settlement_list() to authenticated;
drop function if exists public.kl_settlement_sheet(uuid);
drop function if exists public.kl_settlement_balance(uuid);
drop function if exists public.kl_settlement_payment_undo(uuid, text);
drop function if exists public._kl_settlement_allocate(uuid, numeric, date, text);
drop function if exists public.kl_settlement_set_fx(uuid, text, numeric);
drop function if exists public.kl_agents_unsettled(uuid);
drop function if exists public.kl_booking_agent_set(uuid, uuid, text);
drop function if exists public._kl_settlement_brought(uuid);
drop function if exists public._kl_settlement_open(uuid);
drop function if exists public._kl_soa_takes(uuid, uuid, uuid, date, uuid, date);
drop function if exists public._kl_soa_boxes(uuid);
drop function if exists public._kl_soa_bookings(uuid, uuid);
drop policy if exists "kl settlement payments admin read" on public.kl_settlement_payments;
revoke all on public.kl_settlement_payments from authenticated;
grant execute on function public.kl_settlement_list() to service_role;
drop function if exists public._kl_soa_key_at(text, uuid, text, text);
drop function if exists public._kl_soa_sign(uuid);
delete from public._functions_before where migration = 3541 and signature = '(done)';
