-- 0272 (R5a, 8 Dec 2026): the lifecycle data model of the RKS Changes Spec (sections 5 to 9). Data model and data move only; the screens follow in R5b to R5f.
--  A. lifecycle_steps gets a stable code, the spec number, a kind, optional, the document slots it shares with the Documents tab, "invoice step" and the Container-info column.
--     The RKS Sea FCL / Sea LCL lists are replaced by the spec lists (Import 24 + 3 optional, Export 22). The old rows are switched off, never deleted (old ticks stay as history).
--     Bookings still on the very first list (lc_v3 = false) are moved to the new list too (none of them has a tick).
--  B. ff_step_dates: one row per booking and step that holds a date, tick or no tick ("a step may hold a date without being done"). Version + History + conflict warning.
--  C. ff_containers gets the container-wise date columns (stored once, in Container info). ff_step_eff() = the date a step shows: the earliest container date, else the booking-level date.
--  D. The old Key dates on ff_shipments are COPIED to their steps (steps stay UNTICKED). Until R5f drops the columns, a trigger keeps the steps in step with those columns.
--  E. The DSR functions read the steps (same values: proved before and after). booking_request_date() reads step 1.
--  F. Invoice steps (import 19 to 23, export 16 to 20) are visible only with the Sensitive item "lifecycle_invoice_steps", enforced here (ticks, dates, step list).
--  G. tick_ff_step / ff_recompute_lifecycle: optional steps never block or count until ticked; a tick also stores its date on the step; closing counts every step regardless of what the caller may see.
--  H. More document slots for the shared document store (MBL draft, LEO, Booking copy, Pre-alert, the five invoice/payment slots). Nothing is removed: existing files keep their slot.

------------------------------------------------------------ A. Step catalogue
alter table public.lifecycle_steps
  add column if not exists code text,
  add column if not exists num integer,
  add column if not exists kind text not null default 'tick' check (kind in ('tick', 'container', 'upload', 'cha', 'choice', 'payment', 'close')),
  add column if not exists optional boolean not null default false,
  add column if not exists doc_slots text[],
  add column if not exists invoicing boolean not null default false,
  add column if not exists container_field text;

alter table public.lifecycle_steps disable trigger zz_lifecycle_steps_changed;
alter table public.lifecycle_steps disable trigger aa_route_master_change;

update public.lifecycle_steps set active = false
 where mode in ('Sea FCL', 'Sea LCL') and code is null and public.is_rks_tenant(tenant_id) and active;

insert into public.lifecycle_steps (tenant_id, direction, seq, name, is_closing, mode, code, num, kind, optional, doc_slots, invoicing, container_field)
select t.id, v.direction, v.seq, v.name, v.kind = 'close', m.mode, v.code, v.num, v.kind, v.opt, v.slots, v.inv, v.cf
  from public.tenants t
  cross join (values ('Sea FCL'), ('Sea LCL')) m(mode)
  cross join (values
    -- Import: 24 steps in the spec order, plus the 3 optional ones (num null)
    ('Import', 10, 1,  'imp_request',          'Booking request received',         'tick',      false, null::text[], false, null::text),
    ('Import', 15, null,'imp_booking_confirmed','Booking confirmed (optional)',      'tick',      true,  null,         false, null),
    ('Import', 20, 2,  'imp_stuffing',         'Stuffing done',                    'tick',      false, null,         false, null),
    ('Import', 30, 3,  'imp_si_draft',         'SI Draft received',                'upload',    false, array['SI'],  false, null),
    ('Import', 35, null,'imp_si_confirmed',    'SI confirmed (optional)',          'tick',      true,  null,         false, null),
    ('Import', 40, 4,  'imp_bl_draft',         'MBL and HBL draft received',       'upload',    false, array['MBL_DRAFT','HBL_DRAFT'], false, null),
    ('Import', 50, 5,  'imp_bl_confirm',       'HBL / MBL confirmation given',     'tick',      false, array['MBL','HBL'], false, null),
    ('Import', 55, null,'imp_on_board',        'On board / sailed (optional)',     'tick',      true,  null,         false, null),
    ('Import', 60, 6,  'imp_pol_eta',          'POL ETA confirmed',                'tick',      false, null,         false, null),
    ('Import', 70, 7,  'imp_job_order',        'Job order sent to CFS',            'tick',      false, null,         false, null),
    ('Import', 80, 8,  'imp_odex',             'DO order raised on Odex',          'tick',      false, null,         false, null),
    ('Import', 90, 9,  'imp_arrival_notice',   'Arrival notice sent',              'tick',      false, array['CAN'], false, null),
    ('Import', 100, 10,'imp_do_received',      'DO received',                      'upload',    false, array['DO'],  false, null),
    ('Import', 110, 11,'imp_cha',              'CHA approached us',                'cha',       false, null,         false, null),
    ('Import', 120, 12,'imp_discharged',       'Containers discharged at FPOD',    'container', false, null,         false, 'discharged_on'),
    ('Import', 130, 13,'imp_do_release_cha',   'DO release to CHA',                'tick',      false, null,         false, null),
    ('Import', 140, 14,'imp_port_in',          'Port in',                          'container', false, null,         false, 'port_in_on'),
    ('Import', 150, 15,'imp_port_out',         'Port out',                         'container', false, null,         false, 'port_out_on'),
    ('Import', 160, 16,'imp_cfs_in',           'CFS in',                           'container', false, null,         false, 'cfs_in_on'),
    ('Import', 170, 17,'imp_cfs_out',          'CFS out',                          'container', false, null,         false, 'cfs_out_on'),
    ('Import', 180, 18,'imp_empty_drop',       'Empty drop off',                   'container', false, null,         false, 'empty_dropoff_on'),
    ('Import', 190, 19,'imp_line_freight_inv', 'Line freight invoice received',    'upload',    false, array['LINE_FREIGHT_INV'], true, null),
    ('Import', 200, 20,'imp_line_local_inv',   'Line local invoice received',      'upload',    false, array['LINE_LOCAL_INV'],   true, null),
    ('Import', 210, 21,'imp_cust_freight_inv', 'Freight invoice raised to customer','upload',   false, array['CUST_FREIGHT_INV'], true, null),
    ('Import', 220, 22,'imp_cust_local_inv',   'Local invoice raised to customer', 'upload',    false, array['CUST_LOCAL_INV'],   true, null),
    ('Import', 230, 23,'imp_payment',          'Payment received',                 'payment',   false, array['PAYMENT_PROOF'],    true, null),
    ('Import', 240, 24,'imp_close',            'Close shipment',                   'close',     false, null,         false, null),
    -- Export: 22 steps
    ('Export', 10, 1,  'exp_request',          'Booking request received',         'tick',      false, null,         false, null),
    ('Export', 20, 2,  'exp_line_confirmed',   'Booking confirmed by line',        'upload',    false, array['BOOKING_COPY'], false, null),
    ('Export', 30, 3,  'exp_etd_vessel',       'ETD / vessel confirmed',           'tick',      false, null,         false, null),
    ('Export', 40, 4,  'exp_empty_pickup',     'Empty container pickup',           'container', false, null,         false, 'empty_pickup_on'),
    ('Export', 50, 5,  'exp_stuffing',         'Stuffing done',                    'container', false, null,         false, 'stuffed_on'),
    ('Export', 60, 6,  'exp_sb',               'Shipping bill received',           'upload',    false, array['SHIPPING_BILL'], false, null),
    ('Export', 70, 7,  'exp_si',               'SI received from shipper',         'upload',    false, array['SI'],  false, null),
    ('Export', 80, 8,  'exp_vgm',              'VGM submitted',                    'upload',    false, array['VGM'], false, null),
    ('Export', 90, 9,  'exp_bl_draft',         'MBL and HBL draft',                'upload',    false, array['MBL_DRAFT','HBL_DRAFT'], false, null),
    ('Export', 100, 10,'exp_bl_approved',      'HBL / MBL draft approved by shipper, confirmation given', 'tick', false, null, false, null),
    ('Export', 110, 11,'exp_gate_in',          'Gate-in at POL',                   'container', false, null,         false, 'gate_in_on'),
    ('Export', 120, 12,'exp_leo',              'LEO received',                     'upload',    false, array['LEO'], false, null),
    ('Export', 130, 13,'exp_sailed',           'Containers loaded and vessel sailed','container',false, null,        false, 'sailed_on'),
    ('Export', 140, 14,'exp_bl_released',      'BL released',                      'choice',    false, array['MBL','HBL'], false, null),
    ('Export', 150, 15,'exp_pre_alert',        'Pre-alert sent to destination agent','upload',  false, array['PRE_ALERT'], false, null),
    ('Export', 160, 16,'exp_line_freight_inv', 'Line freight invoice received',    'upload',    false, array['LINE_FREIGHT_INV'], true, null),
    ('Export', 170, 17,'exp_line_local_inv',   'Line local invoice received',      'upload',    false, array['LINE_LOCAL_INV'],   true, null),
    ('Export', 180, 18,'exp_freight_invoice',  'Freight invoice raised to customer or overseas agent','upload', false, array['CUST_FREIGHT_INV'], true, null),
    ('Export', 190, 19,'exp_local_invoice',    'Local invoice raised to customer', 'upload',    false, array['CUST_LOCAL_INV'],   true, null),
    ('Export', 200, 20,'exp_payment',          'Payment received',                 'payment',   false, array['PAYMENT_PROOF'],    true, null),
    ('Export', 210, 21,'exp_empty_return',     'Empty return of container',        'container', false, null,         false, 'empty_return_on'),
    ('Export', 220, 22,'exp_close',            'Close shipment',                   'close',     false, null,         false, null)
  ) v(direction, seq, num, code, name, kind, opt, slots, inv, cf)
 where public.is_rks_tenant(t.id)
   and not exists (select 1 from public.lifecycle_steps x where x.tenant_id = t.id and x.mode = m.mode and x.code = v.code);

alter table public.lifecycle_steps enable trigger zz_lifecycle_steps_changed;
alter table public.lifecycle_steps enable trigger aa_route_master_change;
create unique index if not exists lifecycle_steps_code_uq on public.lifecycle_steps (tenant_id, direction, mode, code) where code is not null;

-- Bookings still on the very first list move to the new list (Sea bookings of a chosen type; none has a tick).
update public.ff_shipments set lc_v3 = true
 where not lc_v3 and booking_type is not null and mode in ('Sea FCL', 'Sea LCL') and public.is_rks_tenant(tenant_id)
   and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = ff_shipments.id and t.unticked_at is null);

create or replace function public.is_invoice_step_code(p_code text) returns boolean
language sql immutable as $$
  select p_code in ('imp_line_freight_inv', 'imp_line_local_inv', 'imp_cust_freight_inv', 'imp_cust_local_inv', 'imp_payment',
                    'exp_line_freight_inv', 'exp_line_local_inv', 'exp_freight_invoice', 'exp_local_invoice', 'exp_payment')
$$;

------------------------------------------------------------ B. Step dates
create table if not exists public.ff_step_dates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  step_code text not null,
  step_date date,
  note text,
  choice text,            -- export step 14: Original / Telex / SWB;  export step 18: Customer / Overseas agent
  party text,
  utr text,               -- payment steps
  source text,            -- where the value first came from (blank = typed on a screen)
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  updated_by_name text,
  unique (ff_shipment_id, step_code)
);
create index if not exists ff_step_dates_ship on public.ff_step_dates (ff_shipment_id);
alter table public.ff_step_dates enable row level security;
revoke all on public.ff_step_dates from anon, authenticated;
grant select on public.ff_step_dates to authenticated;
drop policy if exists "read step dates" on public.ff_step_dates;
create policy "read step dates" on public.ff_step_dates for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.can_read_ff())
         and (not public.is_invoice_step_code(step_code) or (select public.has_sensitive('lifecycle_invoice_steps'))));
-- no insert / update / delete rule: rows are written by the step functions and the Key-dates sync only
drop trigger if exists ff_step_dates_audit on public.ff_step_dates;
create trigger ff_step_dates_audit after insert or update on public.ff_step_dates for each row execute function public.audit_row_change();

-- the ticks of invoice steps follow the same rule
drop policy if exists "read lifecycle ticks" on public.ff_lifecycle_ticks;
create policy "read lifecycle ticks" on public.ff_lifecycle_ticks for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.can_read_ff())
         and ((select public.has_sensitive('lifecycle_invoice_steps'))
              or not exists (select 1 from public.lifecycle_steps st where st.id = step_id and st.invoicing)));

------------------------------------------------------------ C. Container dates
alter table public.ff_containers
  add column if not exists picked_up_on date,        -- import: container picked up (per container, not a listed step)
  add column if not exists discharged_on date,       -- import step 12
  add column if not exists port_in_on date,          -- import 14
  add column if not exists port_out_on date,         -- import 15
  add column if not exists cfs_in_on date,           -- import 16
  add column if not exists cfs_out_on date,          -- import 17
  add column if not exists empty_dropoff_on date,    -- import 18
  add column if not exists empty_pickup_on date,     -- export 4
  add column if not exists stuffed_on date,          -- export 5
  add column if not exists gate_in_on date,          -- export 11
  add column if not exists sailed_on date,           -- export 13 (the earliest is the ATD)
  add column if not exists empty_return_on date;     -- export 21

-- The date a step shows: the earliest container date for a container-wise step, else the booking-level date.
create or replace function public.ff_step_eff(p_ff uuid) returns table (step_code text, eff date)
language sql stable security definer set search_path to 'public' as $$
  select k.code,
         coalesce((select min(case k.code
                     when 'imp_discharged' then c.discharged_on when 'imp_port_in' then c.port_in_on when 'imp_port_out' then c.port_out_on
                     when 'imp_cfs_in' then c.cfs_in_on when 'imp_cfs_out' then c.cfs_out_on when 'imp_empty_drop' then c.empty_dropoff_on
                     when 'exp_empty_pickup' then c.empty_pickup_on when 'exp_stuffing' then c.stuffed_on when 'exp_gate_in' then c.gate_in_on
                     when 'exp_sailed' then c.sailed_on when 'exp_empty_return' then c.empty_return_on end)
                    from public.ff_containers c where c.ff_shipment_id = p_ff), sd.step_date)
    from (select d.step_code code from public.ff_step_dates d where d.ff_shipment_id = p_ff
          union select unnest(array['imp_discharged','imp_port_in','imp_port_out','imp_cfs_in','imp_cfs_out','imp_empty_drop',
                                    'exp_empty_pickup','exp_stuffing','exp_gate_in','exp_sailed','exp_empty_return'])) k
    left join public.ff_step_dates sd on sd.ff_shipment_id = p_ff and sd.step_code = k.code
   where exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = public.auth_tenant_id())
     and (not public.is_invoice_step_code(k.code) or public.has_sensitive('lifecycle_invoice_steps'))
$$;
revoke all on function public.ff_step_eff(uuid) from public, anon;
grant execute on function public.ff_step_eff(uuid) to authenticated;

------------------------------------------------------------ D. Key dates -> steps (copy, then keep in step until R5f)
create or replace function public.ff_keydate_code(p_type text, p_col text) returns text
language sql immutable as $$
  select case when p_type = 'Import' then case p_col
      when 'dsr_booking_request_sent' then 'imp_request' when 'dsr_booking_confirmed' then 'imp_booking_confirmed'
      when 'dsr_si_draft' then 'imp_si_draft' when 'dsr_si_confirmed' then 'imp_si_confirmed'
      when 'dsr_blfinal_confirmed' then 'imp_bl_confirm' when 'dsr_on_board' then 'imp_on_board'
      when 'dsr_actual_arrival' then 'imp_discharged' when 'dsr_cfs_nomination' then 'imp_job_order'
      when 'dsr_odex' then 'imp_odex' when 'dsr_port_out' then 'imp_port_out' when 'dsr_empty_dropoff' then 'imp_empty_drop' end
    when p_type = 'Export' then case p_col
      when 'dsr_booking_request_sent' then 'exp_request' when 'dsr_booking_confirmed' then 'exp_line_confirmed'
      when 'dsr_empty_pickup' then 'exp_empty_pickup' when 'dsr_si_draft' then 'exp_si' when 'dsr_on_board' then 'exp_sailed'
      when 'dsr_bl_draft' then 'exp_bl_draft' when 'dsr_bl_confirm' then 'exp_bl_approved' end
  end
$$;

create or replace function public.ff_sync_keydates() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare r record; v_code text;
begin
  if new.booking_type is null then return null; end if;
  for r in select * from (values
      ('dsr_booking_request_sent', new.dsr_booking_request_sent, case when tg_op = 'UPDATE' then old.dsr_booking_request_sent end),
      ('dsr_booking_confirmed', new.dsr_booking_confirmed, case when tg_op = 'UPDATE' then old.dsr_booking_confirmed end),
      ('dsr_si_draft', new.dsr_si_draft, case when tg_op = 'UPDATE' then old.dsr_si_draft end),
      ('dsr_si_confirmed', new.dsr_si_confirmed, case when tg_op = 'UPDATE' then old.dsr_si_confirmed end),
      ('dsr_blfinal_confirmed', new.dsr_blfinal_confirmed, case when tg_op = 'UPDATE' then old.dsr_blfinal_confirmed end),
      ('dsr_on_board', new.dsr_on_board, case when tg_op = 'UPDATE' then old.dsr_on_board end),
      ('dsr_actual_arrival', new.dsr_actual_arrival, case when tg_op = 'UPDATE' then old.dsr_actual_arrival end),
      ('dsr_cfs_nomination', new.dsr_cfs_nomination, case when tg_op = 'UPDATE' then old.dsr_cfs_nomination end),
      ('dsr_odex', new.dsr_odex, case when tg_op = 'UPDATE' then old.dsr_odex end),
      ('dsr_port_out', new.dsr_port_out, case when tg_op = 'UPDATE' then old.dsr_port_out end),
      ('dsr_empty_dropoff', new.dsr_empty_dropoff, case when tg_op = 'UPDATE' then old.dsr_empty_dropoff end),
      ('dsr_empty_pickup', new.dsr_empty_pickup, case when tg_op = 'UPDATE' then old.dsr_empty_pickup end),
      ('dsr_bl_draft', new.dsr_bl_draft, case when tg_op = 'UPDATE' then old.dsr_bl_draft end),
      ('dsr_bl_confirm', new.dsr_bl_confirm, case when tg_op = 'UPDATE' then old.dsr_bl_confirm end)
    ) x(col, nv, ov) where x.nv is distinct from x.ov loop
    v_code := public.ff_keydate_code(new.booking_type, r.col);
    if v_code is null then continue; end if;
    insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, source, updated_by_name)
    values (new.tenant_id, new.id, v_code, r.nv, 'Key dates', coalesce((select name from public.profiles where id = auth.uid()), 'Key dates'))
    on conflict (ff_shipment_id, step_code) do update
      set step_date = excluded.step_date, version = public.ff_step_dates.version + 1, updated_at = now(), updated_by_name = excluded.updated_by_name
      where public.ff_step_dates.step_date is distinct from excluded.step_date;
  end loop;
  return null;
end $$;
drop trigger if exists zz_ff_sync_keydates on public.ff_shipments;
create trigger zz_ff_sync_keydates after insert or update on public.ff_shipments for each row execute function public.ff_sync_keydates();

-- The copy of what is there today. Steps stay UNTICKED (Siddharth, 8 Dec).
insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, source, updated_by_name)
select s.tenant_id, s.id, public.ff_keydate_code(s.booking_type, k.col), k.v, 'Key dates (R5a copy)', 'R5a migration 0272'
  from public.ff_shipments s
  cross join lateral (values
    ('dsr_booking_request_sent', s.dsr_booking_request_sent), ('dsr_booking_confirmed', s.dsr_booking_confirmed), ('dsr_si_draft', s.dsr_si_draft),
    ('dsr_si_confirmed', s.dsr_si_confirmed), ('dsr_blfinal_confirmed', s.dsr_blfinal_confirmed), ('dsr_on_board', s.dsr_on_board),
    ('dsr_actual_arrival', s.dsr_actual_arrival), ('dsr_cfs_nomination', s.dsr_cfs_nomination), ('dsr_odex', s.dsr_odex),
    ('dsr_port_out', s.dsr_port_out), ('dsr_empty_dropoff', s.dsr_empty_dropoff), ('dsr_empty_pickup', s.dsr_empty_pickup),
    ('dsr_bl_draft', s.dsr_bl_draft), ('dsr_bl_confirm', s.dsr_bl_confirm)) k(col, v)
 where s.booking_type is not null and k.v is not null and public.ff_keydate_code(s.booking_type, k.col) is not null
on conflict (ff_shipment_id, step_code) do nothing;

-- Nothing may be lost: every Key date that has a step must now be on it.
do $$
declare v_lost int;
begin
  select count(*) into v_lost from public.ff_shipments s
   cross join lateral (values
    ('dsr_booking_request_sent', s.dsr_booking_request_sent), ('dsr_booking_confirmed', s.dsr_booking_confirmed), ('dsr_si_draft', s.dsr_si_draft),
    ('dsr_si_confirmed', s.dsr_si_confirmed), ('dsr_blfinal_confirmed', s.dsr_blfinal_confirmed), ('dsr_on_board', s.dsr_on_board),
    ('dsr_actual_arrival', s.dsr_actual_arrival), ('dsr_cfs_nomination', s.dsr_cfs_nomination), ('dsr_odex', s.dsr_odex),
    ('dsr_port_out', s.dsr_port_out), ('dsr_empty_dropoff', s.dsr_empty_dropoff), ('dsr_empty_pickup', s.dsr_empty_pickup),
    ('dsr_bl_draft', s.dsr_bl_draft), ('dsr_bl_confirm', s.dsr_bl_confirm)) k(col, v)
   where s.booking_type is not null and k.v is not null and public.ff_keydate_code(s.booking_type, k.col) is not null
     and not exists (select 1 from public.ff_step_dates d where d.ff_shipment_id = s.id and d.step_code = public.ff_keydate_code(s.booking_type, k.col) and d.step_date = k.v);
  if v_lost > 0 then raise exception 'Key dates not copied: % value(s). Nothing was changed.', v_lost; end if;
end $$;

------------------------------------------------------------ F. Step list: invoice steps only for people with Invoicing view
create or replace function public.ff_steps_for(p_ff uuid) returns setof public.lifecycle_steps
language sql stable security definer set search_path to 'public' as $$
  select st.* from public.ff_steps_raw(p_ff) st
   where exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = public.auth_tenant_id())
     and (not st.invoicing or public.has_sensitive('lifecycle_invoice_steps'))
$$;

------------------------------------------------------------ G. Recompute and tick
create or replace function public.ff_recompute_lifecycle(p_ff uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_total int; v_done int; v_last record; v_closed boolean; v_next text;
begin
  select * into s from public.ff_shipments where id = p_ff;
  if not found then return; end if;
  perform set_config('app.lifecycle_apply', '1', true);
  if s.booking_type is null then
    update public.ff_shipments set lc_stage = 'Not started', lc_done = 0, lc_total = 0, lc_closed = false, lc_next = null,
           lc_last_step = null, lc_last_date = null, lc_last_at = null, lc_last_by = null where id = p_ff;
  else
    -- an optional step counts only once it is ticked or marked Not applicable
    select count(*) into v_total from public.ff_steps_raw(p_ff) st
     where not st.optional or exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.step_id = st.id and t.unticked_at is null);
    select count(*) into v_done from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped;
    select st.name, st.seq, st.is_closing, t.done_on, t.ticked_at, t.ticked_by_name into v_last
      from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id
     where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped order by st.seq desc limit 1;
    select exists (select 1 from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id where t.ff_shipment_id = p_ff and t.unticked_at is null and st.is_closing) into v_closed;
    select st.name into v_next from public.ff_steps_raw(p_ff) st
     where not st.optional
       and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.step_id = st.id and t.unticked_at is null)
     order by st.seq limit 1;
    update public.ff_shipments set lc_stage = coalesce(v_last.name, 'Not started'), lc_done = v_done, lc_total = v_total, lc_closed = v_closed, lc_next = v_next,
           lc_last_step = v_last.name, lc_last_date = v_last.done_on, lc_last_at = v_last.ticked_at, lc_last_by = v_last.ticked_by_name
     where id = p_ff;
  end if;
  perform set_config('app.lifecycle_apply', '', true);
end $$;

create or replace function public.tick_ff_step(p_ff uuid, p_step uuid, p_date date, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; st public.lifecycle_steps%rowtype; v_me text; v_prev date; v_prev_name text;
        v_today date := (now() at time zone 'Asia/Kolkata')::date; v_date date; v_booked date; v_open int; v_paid boolean;
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation') then
    raise exception 'Only Operations, Documentation and Admin can tick a lifecycle step.' using errcode = 'insufficient_privilege';
  end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if s.booking_type is null then raise exception 'Choose Import or Export on the booking first.' using errcode = 'restrict_violation'; end if;
  select * into st from public.ff_steps_for(p_ff) where id = p_step;
  if not found then raise exception 'That step is not on this booking''s list.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = p_ff and step_id = p_step and unticked_at is null) then
    raise exception 'That step is already ticked or skipped.' using errcode = 'restrict_violation';
  end if;
  if p_date is null then raise exception 'Type the Date done. Nothing fills itself.' using errcode = 'check_violation'; end if;
  v_date := p_date;
  v_booked := (s.created_at at time zone 'Asia/Kolkata')::date;
  if v_date > v_today then raise exception 'The date cannot be in the future.' using errcode = 'check_violation'; end if;
  if v_date < v_booked and st.code is distinct from 'imp_request' and st.code is distinct from 'exp_request' then
    raise exception 'The date cannot be before the booking date (%).', to_char(v_booked, 'DD-Mon-YYYY') using errcode = 'check_violation';
  end if;
  select t.done_on, t.step_name into v_prev, v_prev_name from public.ff_lifecycle_ticks t join public.ff_steps_for(p_ff) x on x.id = t.step_id
   where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped and x.seq < st.seq order by x.seq desc limit 1;
  if v_prev is not null and v_date < v_prev and coalesce(trim(p_note), '') = '' then
    raise exception 'This date is earlier than "%" (%). Write the reason in the note to continue.', v_prev_name, to_char(v_prev, 'DD-Mon-YYYY') using errcode = 'check_violation';
  end if;
  if st.is_closing then
    -- every step counts, whatever this person may see; optional steps and Not applicable steps never block
    select count(*) into v_open from public.ff_steps_raw(p_ff) x
     where not x.is_closing and not x.optional and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.step_id = x.id and t.unticked_at is null);
    if v_open > 0 then raise exception 'The last step can be ticked only when every other step is done or skipped (% still open).', v_open using errcode = 'restrict_violation'; end if;
  end if;
  declare v_inv boolean;
  begin
    if public.ff_rules_tenant(s.tenant_id) and auth.uid() is not null then
      v_inv := exists (select 1 from public.invoices i where i.ff_shipment_id = p_ff and i.tenant_id = s.tenant_id and i.doc_kind = 'Tax Invoice' and i.locked_at is not null
                         and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft'));
      if st.name ilike '%invoice raised%' and not v_inv then
        raise exception 'No invoice has been issued for this booking yet. Issue the invoice first, then tick this step.' using errcode = 'restrict_violation';
      end if;
      if st.is_closing and not v_inv and not (public.auth_role() = 'admin' and length(trim(coalesce(p_note, ''))) > 0) then
        raise exception 'This booking has no issued invoice, so it cannot be closed. An Admin can close it with a reason in the note.' using errcode = 'restrict_violation';
      end if;
    end if;
  end;
  if s.hazmat_status = 'Haz' and coalesce(trim(s.msds_path), '') = '' and st.code in ('imp_request', 'exp_line_confirmed') then
    raise exception 'Hazardous cargo needs the MSDS PDF attached (with the UN number and IMO class) before this step.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on, note, date_reason, ticked_by, ticked_by_name)
  values (s.tenant_id, p_ff, p_step, st.name, s.booking_type, v_date, nullif(trim(coalesce(p_note, '')), ''), case when v_prev is not null and v_date < v_prev then trim(p_note) end, auth.uid(), coalesce(v_me, 'Staff'));
  -- the date is stored on the step once, whoever reads it (DSR, Container info, Reports) reads it there
  if st.code is not null then
    insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, updated_by_name)
    values (s.tenant_id, p_ff, st.code, v_date, coalesce(v_me, 'Staff'))
    on conflict (ff_shipment_id, step_code) do update
      set step_date = excluded.step_date, version = public.ff_step_dates.version + 1, updated_at = now(), updated_by_name = excluded.updated_by_name
      where public.ff_step_dates.step_date is distinct from excluded.step_date;
  end if;
  perform public.ff_recompute_lifecycle(p_ff);
end $$;

------------------------------------------------------------ E. The date a booking started
create or replace function public.booking_request_date(p_ship uuid) returns date
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select d.step_date from public.ff_step_dates d where d.ff_shipment_id = s.id and d.step_code in ('imp_request', 'exp_request') limit 1),
                  (s.created_at at time zone 'Asia/Kolkata')::date)
    from public.ff_shipments s where s.id = p_ship and s.tenant_id = public.auth_tenant_id()
$$;

------------------------------------------------------------ E. DSR functions read the steps
CREATE OR REPLACE FUNCTION public.dsr_import_rows()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_fin boolean; v_out jsonb;
begin
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'The DSR is available for RKS only.' using errcode = 'insufficient_privilege'; end if;
  if v_role is null or v_role not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then
    raise exception 'Your role cannot open the DSR.' using errcode = 'insufficient_privilege';
  end if;
  v_fin := v_role in ('admin', 'finance');

  select coalesce(jsonb_agg(r.j order by r.sort_eta nulls last, r.sort_ref), '[]'::jsonb) into v_out from (
    select
      coalesce(s.pod_eta, s.pol_etd) as sort_eta, s.ref as sort_ref,
      (jsonb_build_object(
        'id', s.id, 'ref', s.ref,
        'customer', s.customer_name, 'shipper', s.shipper,
        'containers', coalesce(nullif(substring(s.number_of_containers from '^[[:space:]]*([0-9]+)')::int, 0), cn.cnt, 0),
        'container_nos', coalesce(cn.nos, '[]'::jsonb),
        'pol', s.port_of_loading, 'pod', s.destination,
        'eta_nhava_sheva', s.pod_eta,
        'sector', upper(replace(replace(coalesce(p.country, ''), 'Türkiye', 'Turkey'), 'Turkiye', 'Turkey')),
        'fpod', s.fpod, 'line', s.line_name, 'agent', s.agent_name, 'cha', s.cha_name, 'consignee', s.consignee,
        'vessel', s.vessel_name, 'agent_booking_no', s.agent_booking_no, 'line_booking_no', s.line_booking_no,
        'hbl_no', s.hbl_no, 'mbl_no', s.mbl_no,
        'booking_request_sent', (sd.m->>'imp_request')::date, 'booking_confirmed', (sd.m->>'imp_booking_confirmed')::date,
        'si_draft', (sd.m->>'imp_si_draft')::date, 'si_confirmed', (sd.m->>'imp_si_confirmed')::date, 'blfinal_confirmed', (sd.m->>'imp_bl_confirm')::date,
        'on_board', (sd.m->>'imp_on_board')::date, 'etd_pol', s.pol_etd,
        'actual_arrival', (sd.m->>'imp_discharged')::date,
        'cfs', s.cfs_name, 'cfs_nomination', (sd.m->>'imp_job_order')::date,
        'odex', (sd.m->>'imp_odex')::date, 'port_out', (sd.m->>'imp_port_out')::date,
        'empty_dropoff', (sd.m->>'imp_empty_drop')::date,
        'stage', case when (sd.m->>'imp_empty_drop') is not null then 'Closed'
                      when (sd.m->>'imp_discharged') is not null then 'Arrived' else 'Open' end
      ) || case when v_fin then jsonb_build_object(
        'line_freight_invoice_received', coalesce((sd.m->>'imp_line_freight_inv')::date, f.line_freight_invoice_received),
        'local_line_invoice_received', coalesce((sd.m->>'imp_line_local_inv')::date, f.local_line_invoice_received),
        'our_invoice_ocean_freight', inv.ocean_date, 'our_invoice_local_charges', inv.local_date,
        'payment_received_amount', inv.paid_amount, 'payment_date', inv.paid_date, 'tds_amount', inv.tds_amount
      ) else '{}'::jsonb end) as j
    from public.ff_shipments s
    left join public.sea_ports p on p.id = coalesce(s.port_of_loading_id, (select p2.id from public.sea_ports p2 where lower(p2.name) = lower(s.port_of_loading) order by p2.created_at limit 1))
    left join lateral (
      select count(*)::int cnt, jsonb_agg(c.container_no order by c.created_at) filter (where nullif(trim(c.container_no), '') is not null) nos
        from public.ff_containers c where c.ff_shipment_id = s.id
    ) cn on true
    left join lateral (select coalesce(jsonb_object_agg(e.step_code, e.eff) filter (where e.eff is not null), '{}'::jsonb) m from public.ff_step_eff(s.id) e) sd on true
    left join public.ff_dsr_finance f on v_fin and f.ff_shipment_id = s.id
    left join lateral (
      select
        min(i.invoice_date) filter (where exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars ilike '%freight%')) ocean_date,
        min(i.invoice_date) filter (where exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars not ilike '%freight%')) local_date,
        (select sum(r.amount) from public.invoice_receipts r where r.voided_at is null and r.invoice_id in (select i2.id from public.invoices i2 where i2.ff_shipment_id = s.id and i2.deleted_at is null and i2.cancelled_at is null and i2.is_test = false)) paid_amount,
        (select max(r.received_on) from public.invoice_receipts r where r.voided_at is null and r.invoice_id in (select i2.id from public.invoices i2 where i2.ff_shipment_id = s.id and i2.deleted_at is null and i2.cancelled_at is null and i2.is_test = false)) paid_date,
        (select sum(r.tds_amount) from public.invoice_receipts r where r.voided_at is null and r.invoice_id in (select i2.id from public.invoices i2 where i2.ff_shipment_id = s.id and i2.deleted_at is null and i2.cancelled_at is null and i2.is_test = false)) tds_amount
      from public.invoices i
      where v_fin and i.ff_shipment_id = s.id and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and i.cancelled_at is null and i.is_test = false
    ) inv on true
    where s.tenant_id = v_t and s.booking_type = 'Import' and s.is_test = false and s.deleted_at is null and s.parent_id is null
  ) r;
  return v_out;
end $function$;

CREATE OR REPLACE FUNCTION public.dsr_export_rows()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_out jsonb;
begin
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'The DSR is available for RKS only.' using errcode = 'insufficient_privilege'; end if;
  if v_role is null or v_role not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then
    raise exception 'Your role cannot open the DSR.' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(jsonb_agg(r.j order by r.sort_etd nulls last, r.sort_ref), '[]'::jsonb) into v_out from (
    select s.pol_etd as sort_etd, s.ref as sort_ref,
      jsonb_build_object(
        'id', s.id, 'ref', s.ref, 'booking_no', coalesce(s.line_booking_no, s.agent_booking_no),
        'customer', s.customer_name,
        'booking_request_sent', (sd.m->>'exp_request')::date, 'booking_confirmation_received', (sd.m->>'exp_line_confirmed')::date,
        'empty_pickup', (sd.m->>'exp_empty_pickup')::date,
        'containers', coalesce(nullif(substring(s.number_of_containers from '^[[:space:]]*([0-9]+)')::int, 0), cn.cnt, 0),
        'container_nos', coalesce(cn.nos, '[]'::jsonb),
        'vessel', s.vessel_name, 'pol', s.port_of_loading, 'pod', s.destination, 'fpod', s.fpod,
        'sob', (sd.m->>'exp_sailed')::date, 'pol_etd', s.pol_etd, 'pod_eta', s.pod_eta, 'fpod_eta', s.fpod_eta,
        'line', s.line_name, 'agent_co_loader', s.co_loader,
        'shipper', s.shipper, 'consignee', s.consignee,
        'si_draft', (sd.m->>'exp_si')::date, 'si_confirmation', s.dsr_si_confirmed, 'documents_received', s.dsr_docs_received,
        'bl_draft', (sd.m->>'exp_bl_draft')::date, 'bl_confirm', (sd.m->>'exp_bl_approved')::date,
        'stage', case when coalesce(s.lc_closed, false) then 'Closed' when (sd.m->>'exp_sailed') is not null then 'Sailed' else 'Open' end
      ) as j
    from public.ff_shipments s
    left join lateral (
      select count(*)::int cnt, jsonb_agg(c.container_no order by c.created_at) filter (where nullif(trim(c.container_no), '') is not null) nos
        from public.ff_containers c where c.ff_shipment_id = s.id
    ) cn on true
    left join lateral (select coalesce(jsonb_object_agg(e.step_code, e.eff) filter (where e.eff is not null), '{}'::jsonb) m from public.ff_step_eff(s.id) e) sd on true
    where s.tenant_id = v_t and s.booking_type = 'Export' and s.is_test = false and s.deleted_at is null and s.parent_id is null and coalesce(s.on_hold, false) = false
  ) r;
  return v_out;
end $function$;

CREATE OR REPLACE FUNCTION public.dsr_customer_sheet(p_customer text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_out jsonb;
begin
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'The DSR is available for RKS only.' using errcode = 'insufficient_privilege'; end if;
  if v_role is null or v_role not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then
    raise exception 'Your role cannot open the DSR.' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(jsonb_agg(r.j order by r.sector, r.eta nulls last, r.bno), '[]'::jsonb) into v_out from (
    select x.sector, x.eta, x.bno, jsonb_build_object(
      'booking_no', x.bno, 'hbl_no', x.hbl_no, 'mbl_no', x.mbl_no, 'containers', x.cnt,
      'shipper', x.shipper, 'pol', x.pol, 'pod', x.pod, 'fpod', x.fpod, 'line', x.line, 'vessel', x.vessel,
      'etd_pol', x.etd, 'eta_nhava_sheva', x.eta, 'sector', x.sector) as j
    from (
      select s.hbl_no, s.mbl_no, s.shipper, s.port_of_loading pol, s.destination pod, s.fpod, s.line_name line, s.vessel_name vessel, s.pol_etd etd, s.pod_eta eta,
        coalesce(s.line_booking_no, s.agent_booking_no) bno,
        coalesce(nullif(substring(s.number_of_containers from '^[[:space:]]*([0-9]+)')::int, 0), (select count(*)::int from public.ff_containers c where c.ff_shipment_id = s.id), 0) cnt,
        upper(replace(replace(coalesce(p.country, ''), 'Türkiye', 'Turkey'), 'Turkiye', 'Turkey')) sector,
        (select e.eff from public.ff_step_eff(s.id) e where e.step_code = 'imp_empty_drop') dropoff
      from public.ff_shipments s
      left join public.sea_ports p on p.id = coalesce(s.port_of_loading_id, (select p2.id from public.sea_ports p2 where lower(p2.name) = lower(s.port_of_loading) order by p2.created_at limit 1))
      where s.tenant_id = v_t and s.booking_type = 'Import' and s.is_test = false and s.deleted_at is null and s.parent_id is null
        and coalesce(s.on_hold, false) = false and s.customer_name = p_customer
    ) x where x.dropoff is null
  ) r;
  return v_out;
end $function$;

CREATE OR REPLACE FUNCTION public.dsr_sheet_customers()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_out jsonb;
begin
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'The DSR is available for RKS only.' using errcode = 'insufficient_privilege'; end if;
  if v_role is null or v_role not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then
    raise exception 'Your role cannot open the DSR.' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(jsonb_agg(n order by n), '[]'::jsonb) into v_out from (
    select distinct s.customer_name n from public.ff_shipments s
    where s.tenant_id = v_t and s.booking_type = 'Import' and s.is_test = false and s.deleted_at is null and s.parent_id is null
      and coalesce(s.on_hold, false) = false and nullif(trim(s.customer_name), '') is not null
      and (select e.eff from public.ff_step_eff(s.id) e where e.step_code = 'imp_empty_drop') is null
  ) x;
  return v_out;
end $function$;

------------------------------------------------------------ H. Document slots (the shared store)
alter table public.ff_doc_files drop constraint if exists ff_doc_files_slot_check;
alter table public.ff_doc_files add constraint ff_doc_files_slot_check check (slot in
  ('MBL','HBL','VGM','CLP','SHIPPING_BILL','DO','CAN','FREIGHT_CERT','OFFLOADING_LETTER','CI_PL','SI','MSDS','AWB','HBL_DRAFT','DO_REQUEST','JOB_ORDER',
   'MBL_DRAFT','LEO','BOOKING_COPY','PRE_ALERT','LINE_FREIGHT_INV','LINE_LOCAL_INV','CUST_FREIGHT_INV','CUST_LOCAL_INV','PAYMENT_PROOF'));

-- one recount of every booking on the new lists
do $$
declare r record;
begin
  for r in select id from public.ff_shipments where deleted_at is null and booking_type is not null and public.is_rks_tenant(tenant_id) loop
    perform public.ff_recompute_lifecycle(r.id);
  end loop;
end $$;

do $proof$
declare out text[] := '{}'; kam text := '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}'; chitra text := '{"sub":"0137b53c-1264-43df-82ca-938a564fc977","role":"authenticated"}';
  v jsonb; c text; n int; e text; b uuid; t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; r record;
begin
  update public.profiles set active_tenant_id = t where id in ('594349ec-eea9-40e1-82c9-3cf75ec36ac2','0137b53c-1264-43df-82ca-938a564fc977');
  select count(*) into n from public.ff_step_dates; out := out || format('STEP DATES copied: %s', n);
  select string_agg(step_code || '=' || k, ', ' order by step_code) into e from (select step_code, count(*) k from public.ff_step_dates group by 1) q; out := out || ('BY STEP: ' || e);
  select count(*) into n from public.ff_step_dates d join public.ff_lifecycle_ticks t on t.ff_shipment_id = d.ff_shipment_id and t.unticked_at is null; out := out || format('STEPS TICKED by the copy (expect 0): %s', n);
  select count(*) into n from public.ff_shipments where not lc_v3 and booking_type is not null and mode in ('Sea FCL','Sea LCL') and deleted_at is null; out := out || format('SEA BOOKINGS STILL ON OLD LIST (expect 0): %s', n);
  select id into b from public.ff_shipments where booking_type = 'Import' and is_test = false and deleted_at is null and lc_v3 order by ref limit 1;
  select lc_total into n from public.ff_shipments where id = b; out := out || format('LC_TOTAL import booking (expect 24): %s', n);
  select lc_total into n from public.ff_shipments where booking_type = 'Export' and deleted_at is null and lc_v3 limit 1; out := out || format('LC_TOTAL export booking (expect 22): %s', n);
  -- DSR identical to before
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  v := public.dsr_import_rows(); out := out || format('KAM import rows=%s md5=%s (before: 36 c1069128105030a7be858493c7c6d20f)', jsonb_array_length(v), md5(v::text));
  v := public.dsr_export_rows(); out := out || format('KAM export rows=%s md5=%s (before: 6 e6e273... see below)', jsonb_array_length(v), md5(v::text));
  v := public.dsr_sheet_customers(); out := out || format('KAM sheet_customers n=%s md5=%s (before: 5 e85a7c68df275e411c4f37bf4314c61d)', jsonb_array_length(v), md5(v::text));
  select string_agg(md5(public.dsr_customer_sheet(n)::text), ',' order by n) into c from jsonb_array_elements_text(public.dsr_sheet_customers()) n;
  out := out || format('KAM sheets md5=%s (before: 14d8bda7e37bbcf385c00b49a5c6cad0)', md5(coalesce(c,'')));
  select count(*) into n from public.ff_steps_for(b); out := out || format('KAM steps for import booking (expect 27 = 24 + 3 optional): %s', n);
  -- Chitra
  reset role; set local role authenticated; perform set_config('request.jwt.claims', chitra, true);
  v := public.dsr_import_rows(); out := out || format('CHITRA import rows=%s md5=%s (before: 36 d550f1ef5c27484602e78353acb80e7e)', jsonb_array_length(v), md5(v::text));
  select count(*) into n from public.ff_steps_for(b); out := out || format('CHITRA steps (expect 22: no invoice steps 19-23): %s', n);
  select count(*) into n from public.ff_steps_for(b) where invoicing; out := out || format('CHITRA invoice steps visible (expect 0): %s', n);
  begin perform public.tick_ff_step(b, (select id from public.lifecycle_steps where code = 'imp_payment' and mode = 'Sea FCL' and tenant_id = t), current_date, null); out := out || 'CHITRA TICKED PAYMENT WRONGLY'; exception when others then get stacked diagnostics e = message_text; out := out || ('CHITRA tick of Payment refused: ' || e); end;
  -- synthetic invoice-step date: Admin sees it, Chitra does not
  reset role; insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date) values (t, b, 'imp_line_freight_inv', current_date);
  set local role authenticated; perform set_config('request.jwt.claims', chitra, true);
  select count(*) into n from public.ff_step_dates where ff_shipment_id = b and step_code = 'imp_line_freight_inv'; out := out || format('CHITRA sees invoice-step date (expect 0): %s', n);
  select count(*) into n from public.ff_step_eff(b) where step_code = 'imp_line_freight_inv'; out := out || format('CHITRA ff_step_eff invoice (expect 0): %s', n);
  reset role; set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  select count(*) into n from public.ff_step_dates where ff_shipment_id = b and step_code = 'imp_line_freight_inv'; out := out || format('KAM sees invoice-step date (expect 1): %s', n);
  -- tick stores its date once, recounts, close blocked
  perform public.tick_ff_step(b, (select id from public.lifecycle_steps where code = 'imp_odex' and mode = 'Sea FCL' and tenant_id = t), current_date, 'proof');
  select format('step date odex=%s version=%s; lc_done=%s lc_total=%s', d.step_date, d.version, s.lc_done, s.lc_total) into e from public.ff_step_dates d join public.ff_shipments s on s.id = d.ff_shipment_id where d.ff_shipment_id = b and d.step_code = 'imp_odex'; out := out || ('AFTER TICK: ' || e);
  begin perform public.tick_ff_step(b, (select id from public.lifecycle_steps where code = 'imp_close' and mode = 'Sea FCL' and tenant_id = t), current_date, 'x'); out := out || 'CLOSE WRONGLY ALLOWED'; exception when others then get stacked diagnostics e = message_text; out := out || ('CLOSE refused: ' || e); end;
  -- Key-date trigger keeps the step in step
  reset role;
  update public.ff_shipments set dsr_port_out = '2026-12-01' where id = b;
  select format('after Key-date edit step imp_port_out=%s v%s', step_date, version) into e from public.ff_step_dates where ff_shipment_id = b and step_code = 'imp_port_out'; out := out || e;
  raise exception 'PROOF_RESULT:%', array_to_string(out, E'\n');
end $proof$;
