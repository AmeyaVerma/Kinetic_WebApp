-- 4040: checks on a booking that were missing. RKS and Kinetic; Fedrex has none of these switches and is untouched. No saved booking is changed; every check looks only at a value being changed.
-- 1. Changing the customer, ports or Import/Export after an invoice needs a reason on a Kinetic NVOCC booking too, and on every booking also after a proforma was approved or paid.
-- 2. Dates that cannot be: an ETA more than 180 days after the ETD; on NVOCC bookings also the paper dates that a freight booking already refuses. Packages are 1 or more.
-- 3. Close shipment on a freight booking with an invoice never made needs a note. 4. Earlier rates on the lane come from the rates typed on the booking.
-- 5. For Kinetic freight: which containers of a booking are on an open NVOCC booking (a line on the screen, nothing is refused). Undo: 4040_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4040) then raise exception '4040 has already been run. Nothing was changed.'; end if; end $g$;

-- the reason of a freight change after the invoice is kept beside the ones after an approved HBL draft
alter table public.ff_edit_log drop constraint ff_edit_log_gate_check, add constraint ff_edit_log_gate_check check (gate = any (array['draft approved'::text, 'released'::text, 'invoiced'::text]));

do $x$ declare r text[]; e text[]; d text; begin
  foreach e slice 1 in array array[
    ['public.guard_ff_key_after_invoice()',
     'exists (select 1 from public.invoices i where i.ff_shipment_id = new.id and i.deleted_at is null and coalesce(i.status, '''') not in (''Cancelled'', ''Void'') and i.doc_kind <> ''Proforma'')',
     '(case when v_ctx ~ ''(merge_parties|merge_master_addition|edit_approve_master_addition|decide_master_addition|bl_sync_apply)'' -- 4040: the masters and the BL check have no box for a reason, for them only a final invoice counts, as before
           then exists (select 1 from public.invoices i where i.ff_shipment_id = new.id and i.deleted_at is null and coalesce(i.status, '''') not in (''Cancelled'', ''Void'') and i.doc_kind <> ''Proforma'')
           else public.booking_money_made(null, new.id) end) -- an approved or paid proforma counts too'||E'\n'],
    ['public.guard_ff_key_after_invoice()',
     'begin
  if auth.uid() is null then return new; end if;',
     'declare v_ctx text;
begin
  if auth.uid() is null then return new; end if;
  get diagnostics v_ctx = pg_context;'],
    ['public.guard_ff_key_after_invoice()', 'using errcode = ''restrict_violation'';
  end if;
  return new;', 'using errcode = ''restrict_violation'';
  end if;
  if coalesce(trim(new.edit_reason), '''') <> '''' and new.edit_reason is distinct from old.edit_reason and public.booking_money_made(null, new.id) then -- 4040: the reason was asked and then lost
    insert into public.ff_edit_log (tenant_id, ff_shipment_id, gate, fields, reason, by_name)
    values (new.tenant_id, new.id, ''invoiced'', concat_ws('', '', case when new.booking_party_id is distinct from old.booking_party_id then ''customer'' end, case when new.booking_type is distinct from old.booking_type then ''Import/Export'' end,
      case when new.incoterm is distinct from old.incoterm then ''Incoterm'' end, case when (new.port_of_loading_id, new.port_of_loading) is distinct from (old.port_of_loading_id, old.port_of_loading) then ''POL'' end,
      case when (new.destination_port_id, new.destination) is distinct from (old.destination_port_id, old.destination) then ''POD'' end, case when (new.line_id, new.line_name) is distinct from (old.line_id, old.line_name) then ''line'' end),
      trim(new.edit_reason), coalesce((select name from public.profiles where id = auth.uid()), ''Staff''));
  end if;
  return new;'],
    ['public.rks_booking_history_detail(uuid)', '    union all
    select r.changed_at,', '    union all
    select g.at, coalesce(g.by_name, ''Staff''), ''Booking'', ''Reason for the change ('' || g.fields || '')'', null, g.reason from public.ff_edit_log g where g.ff_shipment_id = p_ff and g.tenant_id = v_t and g.gate = ''invoiced'' -- 4040
    union all
    select r.changed_at,'],
    ['public.guard_voyage_dates()',
     '  return new;
end', '  if new.pod_eta - new.pol_etd > 180 and (new.pol_etd, new.pod_eta) is distinct from (o.pol_etd, o.pod_eta) then -- 4040
    raise exception ''POD ETA (%) is % days after POL ETD (%). Check the year.'', public._day(new.pod_eta), new.pod_eta - new.pol_etd, public._day(new.pol_etd) using errcode = ''check_violation'';
  end if;
  return new;
end'],
    ['public.tick_ff_step(uuid,uuid,date,text)',
     '      raise exception ''The shipment cannot be closed yet: %.'', array_to_string(v_missing, ''; '') using errcode = ''restrict_violation'';
    end if;', '      raise exception ''The shipment cannot be closed yet: %.'', array_to_string(v_missing, ''; '') using errcode = ''restrict_violation'';
    end if;
    -- 4040: what is still open (an invoice never made, the DO, a credit note) is said, and a note closes it, as Ask to close does
    if public.auto_close_rule(s.tenant_id) and length(coalesce(v_note, '''')) < 3 then
      v_missing := public._rks_close_notes(p_ff);
      if coalesce(array_length(v_missing, 1), 0) > 0 then
        raise exception ''Before closing: %. Write in the note why it closes anyway.'', array_to_string(v_missing, ''; '') using errcode = ''restrict_violation'';
      end if;
    end if;'],
    ['public.rks_lane_memory_new(uuid,uuid,uuid)',
     'coalesce(r.s, 0), coalesce(r.b, 0), coalesce(r.rb, 0)', 'nullif(r.s, 0), nullif(r.b, 0), nullif(r.rb, 0)'],
    ['public._kl_change_lines(text,text,jsonb,jsonb)', '"booking_party_id":"Customer","booking_date"', '"booking_party_id":"Customer","edit_reason":"Reason for the change","booking_date"'], -- 4040: the reason shows in the history
    ['public._kl_change_lines(text,text,jsonb,jsonb)', 'if k = ''msds_path'' then', 'if k = ''edit_reason'' then b := null; elsif k = ''msds_path'' then'],
    ['public.rks_lane_memory(uuid)', '', '']] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if not exists (select 1 from public._functions_before where migration = 4040 and signature = e[1]) then
      insert into public._functions_before (migration, signature, body) values (4040, e[1], d); end if;
    continue when e[2] = '';
    if (length(d) - length(replace(d, e[2], ''))) / length(e[2]) <> 1 then raise exception '4040: % has changed near: %', e[1], left(e[2], 50); end if;
    d := replace(d, e[2], e[3]);
    execute d;
  end loop;
end $x$;

-- an invoice that was made, or a proforma that was approved or paid, on a freight booking (p_ff) or an NVOCC booking (p_bk)
create function public.booking_money_made(p_bk uuid, p_ff uuid) returns boolean language sql stable security definer set search_path = '' as $f$
  select exists (select 1 from public.invoices i where (i.booking_id = p_bk or i.ff_shipment_id = p_ff) and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void')
    and (i.doc_kind <> 'Proforma' or public._invoice_settled(i.id) > 0 or exists (select 1 from public.rks_invoice_approvals a where a.invoice_id = i.id and a.status = 'Approved')))
$f$;
revoke all on function public.booking_money_made(uuid, uuid) from public, anon, authenticated;

alter table public.bookings add column edit_reason text;
comment on column public.bookings.edit_reason is '4040: why the customer, a port or the direction was changed after an invoice or an approved proforma';

create function public.guard_nv_booking_checks() returns trigger language plpgsql security definer set search_path = '' as $f$
declare o public.bookings; r record; v_etd date := public.rks_ist_date(new.etd); v_eta date := public.rks_ist_date(new.eta); v_ctx text;
begin
  if new.module is distinct from 'nvocc' or not public.kl_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'UPDATE' then
    o := old;
    if auth.uid() is not null and (new.booking_party_id, new.booking_party_name, new.direction, new.pol, new.pod) is distinct from (o.booking_party_id, o.booking_party_name, o.direction, o.pol, o.pod)
       and (coalesce(btrim(new.edit_reason), '') = '' or new.edit_reason is not distinct from o.edit_reason) and public.booking_money_made(new.id, null) then
      get diagnostics v_ctx = pg_context; -- joining two records of one customer, or a corrected name in the master, is not a new customer or port
      if v_ctx !~ '(merge_parties|sync_party_rename|sync_port_rename|kl_roll_over)' then
        raise exception 'This booking has an invoice. Changing the customer, a port or Import/Export needs a reason.' using errcode = 'restrict_violation';
      end if;
    end if;
  end if;
  if new.packages < 1 and new.packages is distinct from o.packages and (tg_op = 'UPDATE' or new.packages < 0) then
    raise exception 'Packages must be a whole number, 1 or more.' using errcode = 'check_violation'; end if;
  if new.measurement_m3 < 0 and new.measurement_m3 is distinct from o.measurement_m3 then raise exception 'The measurement cannot be less than zero.' using errcode = 'check_violation'; end if;
  if not public.date_order_rule(new.tenant_id) then return new; end if;
  for r in select * from (values ('ETD', v_etd, public.rks_ist_date(o.etd)), ('ETA', v_eta, public.rks_ist_date(o.eta)), ('HBL date', new.hbl_date, o.hbl_date), ('MBL date', new.mbl_date, o.mbl_date),
      ('IGM date', new.igm_date, o.igm_date), ('Arrival date', new.arrival_date, o.arrival_date), ('DO valid up to', new.do_valid_upto, o.do_valid_upto)) x(label, n, was)
    where x.n is not null and x.n is distinct from x.was and public._far_date(x.n) limit 1 loop
    raise exception '% % is years away. Check the year.', r.label, public._day(r.n) using errcode = 'check_violation';
  end loop;
  if v_eta - v_etd > 180 and (v_etd, v_eta) is distinct from (public.rks_ist_date(o.etd), public.rks_ist_date(o.eta)) then
    raise exception 'ETA (%) is % days after ETD (%). Check the year.', public._day(v_eta), v_eta - v_etd, public._day(v_etd) using errcode = 'check_violation'; end if;
  if new.arrival_date < v_etd and new.arrival_date is distinct from o.arrival_date then
    raise exception 'Arrival date (%) is before the vessel sailed (%).', public._day(new.arrival_date), public._day(v_etd) using errcode = 'check_violation'; end if;
  if new.do_valid_upto < v_etd and new.do_valid_upto is distinct from o.do_valid_upto then
    raise exception 'DO valid up to (%) is before the vessel sailed (%).', public._day(new.do_valid_upto), public._day(v_etd) using errcode = 'check_violation'; end if;
  if v_etd - new.igm_date > 60 and new.igm_date is distinct from o.igm_date then
    raise exception 'IGM date (%) is long before the vessel sailed (%). Check the year.', public._day(new.igm_date), public._day(v_etd) using errcode = 'check_violation'; end if;
  return new;
end $f$;
revoke all on function public.guard_nv_booking_checks() from public, anon, authenticated;
create trigger ac_guard_nv_booking_checks before insert or update on public.bookings for each row execute function public.guard_nv_booking_checks();

create function public.guard_ff_booking_checks() returns trigger language plpgsql security definer set search_path = '' as $f$
declare o public.ff_shipments; v_etd date := public.rks_ist_date(new.pol_etd); v_pod date := public.rks_ist_date(new.pod_eta); v_p text := btrim(coalesce(new.packages, ''));
begin
  if not public.ff_rules_tenant(new.tenant_id) or new.deleted_at is not null then return new; end if;
  if tg_op = 'UPDATE' then o := old; end if;
  -- the box takes "500" and "500 cartons"; a minus, a decimal, a zero or no number at all is a slip
  if v_p <> '' and new.packages is distinct from o.packages and (v_p !~ '[1-9]' or v_p ~ '^-' or v_p ~ '^[0-9]+\.[0-9]{1,2}$') then
    raise exception 'Packages must be a whole number, 1 or more.' using errcode = 'check_violation'; end if;
  if not public.date_order_rule(new.tenant_id) then return new; end if;
  if v_pod - v_etd > 180 and (v_etd, v_pod) is distinct from (public.rks_ist_date(o.pol_etd), public.rks_ist_date(o.pod_eta)) then
    raise exception 'POD ETA (%) is % days after POL ETD (%). Check the year.', public._day(v_pod), v_pod - v_etd, public._day(v_etd) using errcode = 'check_violation'; end if;
  if v_etd - new.igm_date > 60 and new.igm_date is distinct from o.igm_date then
    raise exception 'IGM date (%) is long before the vessel sailed (%). Check the year.', public._day(new.igm_date), public._day(v_etd) using errcode = 'check_violation'; end if;
  return new;
end $f$;
revoke all on function public.guard_ff_booking_checks() from public, anon, authenticated;
create trigger ac_guard_ff_booking_checks before insert or update on public.ff_shipments for each row execute function public.guard_ff_booking_checks();

-- the last bookings on the lane: the rates typed on each booking, as New booking shows them. Empty when no rate was typed (it was 0)
create or replace function public.rks_lane_memory(p_ff uuid) returns table(ff_id uuid, ref text, created_on date, sell_usd numeric, buy_usd numeric)
 language plpgsql stable security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); v_party uuid; v_pol uuid; v_pod uuid; v_created timestamptz; v_ref text;
begin
  if not public.is_admin() or v_t is null then return; end if;
  select f.booking_party_id, f.port_of_loading_id, f.destination_port_id, f.created_at, f.ref into v_party, v_pol, v_pod, v_created, v_ref from public.ff_shipments f where f.id = p_ff and f.tenant_id = v_t;
  if not found or v_party is null or v_pol is null or v_pod is null then return; end if;
  return query
  with last5 as (select f.id, f.ref as r, f.created_at from public.ff_shipments f
                  where f.tenant_id = v_t and f.id <> p_ff and f.booking_party_id = v_party and f.port_of_loading_id = v_pol and f.destination_port_id = v_pod
                    and f.deleted_at is null and not f.is_test and f.parent_id is null
                    and (f.created_at < v_created or (f.created_at = v_created and coalesce(f.ref, '') < coalesce(v_ref, '')))
                  order by f.created_at desc limit 5),
  qty as (select c.ff_shipment_id as fid, c.size_type as t, count(*)::numeric as n from public.ff_containers c where c.ff_shipment_id in (select id from last5) group by 1, 2),
  r as (select a.ff_shipment_id as fid, sum(a.sell_rate * greatest(coalesce(q.n, a.saved_qty, 0), 0)) as s, sum(a.buy_rate * greatest(coalesce(q.n, a.saved_qty, 0), 0)) as b
          from public.ff_agent_rates a left join qty q on q.fid = a.ff_shipment_id and q.t = a.container_type
         where a.tenant_id = v_t and a.currency = 'USD' and a.ff_shipment_id in (select id from last5) group by 1)
  select l.id, l.r, l.created_at::date, nullif(r.s, 0), nullif(r.b, 0) from last5 l left join r on r.fid = l.id order by l.created_at desc;
end $f$;

create function public.nvocc_boxes_on(p_ff uuid) returns table(container_no text, booking_ref text) language sql stable security definer set search_path = '' as $f$
  select distinct on (c.container_no) c.container_no, b.booking_ref
    from public.ff_shipments s join public.ff_containers c on c.ff_shipment_id = s.id
    join public.bookings b on b.tenant_id = s.tenant_id and b.module = 'nvocc' and c.container_no = any (b.container_nos)
   where s.id = p_ff and s.tenant_id = public.auth_tenant_id() and s.deleted_at is null and s.closed_at is null and public.kl_tenant(s.tenant_id) and public.can_read_ff()
     and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not coalesce(b.is_test, false)
     and not exists (select 1 from public.booking_milestones m where m.booking_id = b.id and m.key = 'lc_close' and m.completed_at is not null)
     and not exists (select 1 from public.booking_containers bc join public.containers x on x.id = bc.container_id where bc.booking_id = b.id and upper(x.container_no) = c.container_no and bc.released_at is not null)
   order by c.container_no, b.created_at desc
$f$;
revoke all on function public.nvocc_boxes_on(uuid) from public, anon;
grant execute on function public.nvocc_boxes_on(uuid) to authenticated;

insert into public._functions_before (migration, signature, body) values (4040, '(done)', 'select 1');
notify pgrst, 'reload schema';
