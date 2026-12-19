-- 1570 (RKS change 7 of the 19 Dec list, approved by Siddharth 18 Dec 11:47 PM IST "Go with this"): roll-over at POL and transhipment.
--
-- Approved spec: "button at transhipment AND POL loading; fields: where (POL/TS port), old vessel/voy, new vessel/voy/ETA,
-- reason group Customer (cargo/docs late, customs hold) or Line/Agent (space, overbooking, port omission, no equipment) + comment;
-- booking switches to new vessel/ETA, marker on lifecycle, multiple roll-overs kept; report by agent, line, port, reason, days added."
--
-- 1) ff_rollovers: one row per roll-over of a booking (ff_shipments). Every roll-over is kept. It saves where (POL or a
--    transhipment port), the old and new vessel and voyage, the old and new ETA at POD, the days added, the reason group and reason,
--    the comment, and the agent and line the booking had at that moment (so the report still reads right if they change later).
--    Company-scoped; read by whoever can read the booking's vessels (same rule as ff_tranship_vessels). Nobody writes it directly.
-- 2) ff_roll_over(...): the only way in. It checks the person may edit the booking (rb.shipment.use, or Admin), saves the row and
--    switches the booking:
--      POL: the booking's vessel and voyage become the new ones, POD ETA the new ETA (and POL ETD when one is given). A POL roll-over
--           is refused once "On board / sailed" is ticked.
--      Transhipment: the chosen transhipment leg (ff_tranship_vessels) gets the new vessel, voyage and POD ETA (and its ETD from
--           the port when given); with no leg saved yet, a new leg is added at the typed port. The booking's POD ETA becomes the new
--           ETA when the leg is the last one.
--    The booking's own triggers still run (planned dates of the lifecycle steps follow the new ETD and ETA; audit and History).
-- Undo: 1570_undo.sql.
begin;

create table if not exists public.ff_rollovers (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null default public.auth_tenant_id() references public.tenants(id),
  ff_shipment_id   uuid not null references public.ff_shipments(id) on delete cascade,
  at_where         text not null check (at_where in ('POL', 'TS')),
  port_name        text,
  tranship_id      uuid references public.ff_tranship_vessels(id) on delete set null,
  old_vessel       text,
  old_voyage       text,
  old_eta          date,
  new_vessel       text not null check (length(btrim(new_vessel)) > 0),
  new_voyage       text,
  new_etd          date,
  new_eta          date not null,
  days_added       integer,
  reason_group     text not null check (reason_group in ('Customer', 'Line/Agent')),
  reason           text not null check (reason in ('cargo_docs_late', 'customs_hold', 'space', 'overbooking', 'port_omission', 'no_equipment')),
  comment          text,
  booking_type     text,
  agent_name       text,
  line_name        text,
  rolled_at        timestamptz not null default now(),
  rolled_by        uuid default auth.uid(),
  rolled_by_name   text,
  constraint ff_rollovers_reason_in_group check (
    (reason_group = 'Customer' and reason in ('cargo_docs_late', 'customs_hold'))
    or (reason_group = 'Line/Agent' and reason in ('space', 'overbooking', 'port_omission', 'no_equipment')))
);
create index if not exists ff_rollovers_shipment_idx on public.ff_rollovers (ff_shipment_id, rolled_at);
create index if not exists ff_rollovers_tenant_idx on public.ff_rollovers (tenant_id, rolled_at desc);

alter table public.ff_rollovers enable row level security;
drop policy if exists "read ff_rollovers" on public.ff_rollovers;
create policy "read ff_rollovers" on public.ff_rollovers for select using (
  tenant_id = (select public.auth_tenant_id())
  and (select public.acc_gate_any(array['rb.overview.view', 'rb.shipment.view', 'tracker.page.view', 'bookings.list.view', 'rep.bookings.view', 'rep.shipments.view'], public.can_read_ff()))
);
revoke all on public.ff_rollovers from anon;
revoke insert, update, delete on public.ff_rollovers from authenticated;
grant select on public.ff_rollovers to authenticated;

drop trigger if exists ff_rollovers_audit on public.ff_rollovers;
create trigger ff_rollovers_audit after insert or update or delete on public.ff_rollovers
  for each row execute function public.audit_row_change();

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

commit;
