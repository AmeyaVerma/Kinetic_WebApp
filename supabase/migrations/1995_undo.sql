-- Undo 1995: back to the 1570 roll-over function (no at-fault party) and drops ff_rollovers.at_fault. Who was at fault on each
-- roll-over saved since 1995 is lost; the roll-overs themselves stay. Put the app back to before 1995 first.
begin;
drop function if exists public.ff_roll_over(uuid, text, uuid, text, text, text, text, text, date, date, text, text, text);
alter table public.ff_rollovers drop constraint if exists ff_rollovers_at_fault_check;
alter table public.ff_rollovers drop column if exists at_fault;

create or replace function public.ff_roll_over(
  p_ff uuid, p_where text, p_tranship uuid, p_port text,
  p_old_vessel text, p_old_voyage text,
  p_new_vessel text, p_new_voyage text, p_new_etd date, p_new_eta date,
  p_reason text, p_comment text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  s public.ff_shipments%rowtype; tv public.ff_tranship_vessels%rowtype;
  v_group text; v_me text; v_id uuid; v_vessel text; v_voyage text; v_old_eta date; v_port text;
  v_old_vessel text; v_old_voyage text; v_last boolean := true; v_tranship uuid; v_vessel_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = 'insufficient_privilege'; end if;
  if not (public.auth_role() = 'admin' or public.acc_gate('rb.shipment.use', public.can_write_ff())) then
    raise exception 'You do not have access to change this booking''s vessel. Ask an Admin.' using errcode = 'insufficient_privilege';
  end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null for update;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(s.lc_closed, false) or s.closed_at is not null then raise exception 'This booking is closed.' using errcode = 'restrict_violation'; end if;
  if s.workflow_status = 'Cancelled' then raise exception 'This booking is cancelled.' using errcode = 'restrict_violation'; end if;
  if p_where not in ('POL', 'TS') then raise exception 'Choose where it rolled over: POL or transhipment.' using errcode = 'check_violation'; end if;

  v_group := case when p_reason in ('cargo_docs_late', 'customs_hold') then 'Customer'
                  when p_reason in ('space', 'overbooking', 'port_omission', 'no_equipment') then 'Line/Agent' end;
  if v_group is null then raise exception 'Choose the reason for the roll-over.' using errcode = 'check_violation'; end if;
  v_vessel := upper(btrim(coalesce(p_new_vessel, '')));
  v_voyage := nullif(upper(btrim(coalesce(p_new_voyage, ''))), '');
  if v_vessel = '' then raise exception 'Type the new vessel.' using errcode = 'check_violation'; end if;
  if p_new_eta is null then raise exception 'Type the new ETA.' using errcode = 'check_violation'; end if;
  if p_new_etd is not null and p_new_eta < p_new_etd then raise exception 'The new ETA cannot be before the new ETD.' using errcode = 'check_violation'; end if;

  select name into v_me from public.profiles where id = auth.uid();
  v_old_eta := (s.pod_eta at time zone 'UTC')::date;

  if p_where = 'POL' then
    if exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id
               where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped and st.code in ('imp_on_board', 'exp_sailed')) then
      raise exception 'This booking has sailed from POL. Choose transhipment, or untick On board / sailed first.' using errcode = 'restrict_violation';
    end if;
    v_old_vessel := s.vessel_name; v_old_voyage := s.voyage_no;
    v_port := coalesce(nullif(btrim(coalesce(s.port_of_loading, '')), ''), s.origin);
    select v.id into v_vessel_id from public.vessels v where v.tenant_id = s.tenant_id and upper(btrim(v.name)) = v_vessel and v.merged_into is null limit 1;
    update public.ff_shipments set
      vessel_name = v_vessel, voyage_no = v_voyage, voyage_id = null, vessel_id = v_vessel_id,
      pol_etd = coalesce((p_new_etd::timestamp at time zone 'UTC'), pol_etd),
      pod_eta = (p_new_eta::timestamp at time zone 'UTC')
    where id = p_ff;
  else
    if p_tranship is not null then
      select * into tv from public.ff_tranship_vessels where id = p_tranship and ff_shipment_id = p_ff for update;
      if not found then raise exception 'That transhipment vessel is not on this booking.' using errcode = 'no_data_found'; end if;
      v_old_vessel := tv.vessel_name; v_old_voyage := tv.voyage; v_port := tv.port_name;
      v_old_eta := coalesce(tv.pod_eta, v_old_eta);
      v_last := not exists (select 1 from public.ff_tranship_vessels x where x.ff_shipment_id = p_ff and x.seq > tv.seq);
      update public.ff_tranship_vessels set vessel_name = v_vessel, voyage = v_voyage, etd = coalesce(p_new_etd, etd), pod_eta = p_new_eta
        where id = tv.id;
      v_tranship := tv.id;
    else
      v_port := nullif(btrim(coalesce(p_port, '')), '');
      if v_port is null then raise exception 'Type the transhipment port.' using errcode = 'check_violation'; end if;
      v_old_vessel := nullif(upper(btrim(coalesce(p_old_vessel, ''))), '');
      v_old_voyage := nullif(upper(btrim(coalesce(p_old_voyage, ''))), '');
      insert into public.ff_tranship_vessels (tenant_id, ff_shipment_id, seq, vessel_name, voyage, port_name, etd, pod_eta)
      values (s.tenant_id, p_ff, coalesce((select max(seq) from public.ff_tranship_vessels where ff_shipment_id = p_ff), 0) + 1,
              v_vessel, v_voyage, v_port, p_new_etd, p_new_eta)
      returning id into v_tranship;
    end if;
    if v_last then
      update public.ff_shipments set pod_eta = (p_new_eta::timestamp at time zone 'UTC') where id = p_ff;
    end if;
  end if;

  insert into public.ff_rollovers (tenant_id, ff_shipment_id, at_where, port_name, tranship_id, old_vessel, old_voyage, old_eta,
    new_vessel, new_voyage, new_etd, new_eta, days_added, reason_group, reason, comment, booking_type, agent_name, line_name,
    rolled_by, rolled_by_name)
  values (s.tenant_id, p_ff, p_where, v_port, v_tranship, v_old_vessel, v_old_voyage, v_old_eta,
    v_vessel, v_voyage, p_new_etd, p_new_eta, case when v_old_eta is null then null else p_new_eta - v_old_eta end, v_group, p_reason,
    nullif(btrim(coalesce(p_comment, '')), ''), s.booking_type, s.agent_name, coalesce(s.line_name, s.carrier_name),
    auth.uid(), v_me)
  returning id into v_id;
  return v_id;
end $$;

revoke all on function public.ff_roll_over(uuid, text, uuid, text, text, text, text, text, date, date, text, text) from public, anon;
grant execute on function public.ff_roll_over(uuid, text, uuid, text, text, text, text, text, date, date, text, text) to authenticated;

notify pgrst, 'reload schema';
commit;
