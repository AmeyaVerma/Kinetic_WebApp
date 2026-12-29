-- 4037 · Home next steps, lifecycle and links that lead nowhere (test of 28 Dec 2026). RKS and Kinetic. Each function starts from its text in the database today; only the named place changes.
--  1. sales_yet_to_make: also names the sales invoices and proformas already made for the same charges, so Home says "Connect" and not "Make our invoice" for a booking that is billed.
--  2. _kl_to_invoice: also says which parts have a proforma. unbilled_proformas(): new, the proformas of the not yet billed bookings with where they stand, for the next step on Home.
--  3. record_job_order_mail: no job order for a booking whose final port is not Nhava Sheva (the rule of 3430 and 4017, now also when it is sent).
--  4. kl_invoice_step_tick: Freight or Local invoice is not ticked sent while there is no invoice of that kind (freight bookings refuse this already).
--  5. ff_steps_raw, ff_recompute_lifecycle, ff_step_eff: on a booking that goes on to an ICD the two CFS steps carry the ICD's name and follow the ICD in and out dates that the container screen keeps.
--  6. rks_alerts: a draft or void invoice is not "unpaid". Approval notices are marked read once the request is decided.
--  7. _line_freight_admin: an Admin is told that Zoho Books is not connected, not that the page is for Admins.
-- Undo: 4037_undo.sql. Website and database can go live in any order.
do $once$ begin if exists (select 1 from public._functions_before where migration = 4037 and signature = '(done)') then raise exception '4037 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $x$ declare r text[]; d text; begin
  foreach r slice 1 in array array[
    ['public.sales_yet_to_make()', '''since'', (min(d.created_at) at time zone ''Asia/Kolkata'')::date,', '''since'', (min(d.created_at) at time zone ''Asia/Kolkata'')::date,
             ''billed'', (select coalesce(jsonb_agg(jsonb_build_object(''id'', i.id, ''ref'', coalesce(i.erp_ref, i.invoice_no), ''kinds'', to_jsonb(k.k), ''proforma'', i.doc_kind = ''Proforma'', ''waiting'', i.doc_kind = ''Proforma'' and public._purchase_waiting(i.id)) order by i.invoice_date, i.erp_ref), ''[]''::jsonb) -- 4037: what is billed already
                from public.invoices i cross join lateral (select case when public.is_rks_tenant(i.tenant_id) then public._rks_invoice_kinds(i.id) else public._kl_invoice_kinds(i.id) end k) k
               where i.type = ''AR'' and not coalesce(i.is_test, false) and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '''') not in (''Cancelled'', ''Void'') and (i.doc_kind = ''Proforma'' or i.doc_kind = ''Tax Invoice'' and coalesce(i.status, '''') <> ''Draft'')
                 and (i.ff_shipment_id = s.id or s.id is null and i.booking_id = b.id) and k.k && array[''freight'', ''local'']),'],
    ['public._kl_to_invoice(uuid,uuid)', '''proforma'', u.proforma)', '''proforma'', u.proforma, ''proforma_parts'', public._proforma_parts(p_booking))'],
    ['public.record_job_order_mail(uuid,uuid,text,text,text,text,jsonb,text,boolean)', '  if coalesce(trim(p_to), '''') = '''' or', '  if not public._needs_job_order(s.fpod, s.destination) then raise exception ''No job order for this booking: its final port is %. Job orders are only for Nhava Sheva.'', coalesce(nullif(btrim(s.fpod), ''''), s.destination) using errcode = ''restrict_violation''; end if; -- 4037
  if coalesce(trim(p_to), '''') = '''' or'],
    ['public.kl_invoice_step_tick(uuid,text,date)', '  select name into v_me from public.profiles where id = auth.uid();', '  if p_on is not null and not exists (select 1 from public.ff_invoice_steps e where e.booking_id = p_booking and e.side = ''sales'' and e.kind = p_kind and e.removed_at is null)
     and not exists (select 1 from public.invoices i where i.booking_id = p_booking and i.type = ''AR'' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '''') not in (''Cancelled'', ''Void'') and p_kind = any (public._kl_invoice_kinds(i.id))) then -- 4037
    raise exception ''There is no % invoice on this booking yet. Make it in Invoicing and get it approved, or upload it here, then tick this step.'', p_kind using errcode = ''restrict_violation'';
  end if;
  select name into v_me from public.profiles where id = auth.uid();'],
    ['public.ff_steps_raw(uuid)', '  select st.* from public.lifecycle_steps st join public.ff_shipments s on s.id = p_ff', '  -- 4037: goes on to an ICD: these two steps are the ICD''s, by name and by the container dates they follow
  select x.* from public.lifecycle_steps st join public.ff_shipments s on s.id = p_ff
   cross join lateral jsonb_populate_record(st, case when st.code in (''imp_cfs_in'', ''imp_cfs_out'') and public.ff_fpod_differs(s.fpod, s.destination, s.fpod_port_id, s.destination_port_id)
     then jsonb_build_object(''name'', btrim(s.fpod) || case st.code when ''imp_cfs_in'' then '' in'' else '' out'' end, ''container_field'', case st.code when ''imp_cfs_in'' then ''fpod_in_on'' else ''fpod_out_on'' end) else ''{}''::jsonb end) x'],
    ['public.ff_recompute_lifecycle(uuid)', 'select st.name into v_next from public.lifecycle_steps st where', 'select st.name into v_next from public.ff_steps_raw(p_ff) st where'],
    ['public.ff_step_eff(uuid)', 'when ''imp_cfs_in'' then c.cfs_in_on when ''imp_cfs_out'' then c.cfs_out_on', 'when ''imp_cfs_in'' then case when z.icd then c.fpod_in_on else c.cfs_in_on end when ''imp_cfs_out'' then case when z.icd then c.fpod_out_on else c.cfs_out_on end'],
    ['public.ff_step_eff(uuid)', 'from public.ff_containers c where c.ff_shipment_id = p_ff)', 'from public.ff_containers c cross join (select coalesce((select public.ff_fpod_differs(f.fpod, f.destination, f.fpod_port_id, f.destination_port_id) from public.ff_shipments f where f.id = p_ff), false) icd) z where c.ff_shipment_id = p_ff)'],
    ['public.rks_alerts()', 'i.doc_kind = ''Tax Invoice'' and coalesce(i.status, '''') <> ''Cancelled''', 'i.doc_kind = ''Tax Invoice'' and coalesce(i.status, '''') not in (''Cancelled'', ''Draft'', ''Void'')'],
    ['public._line_freight_admin()', 'not public.is_company_admin(v_t) or not public.zoho_books_tenant_on(v_t) then', 'not public.is_company_admin(v_t) then'],
    ['public._line_freight_admin()', '  return v_t;', '  if not public.zoho_books_tenant_on(v_t) then raise exception ''Zoho Books is not connected for this company, so there is no line freight to show.'' using errcode = ''restrict_violation''; end if; -- 4037
  return v_t;']] loop
    d := pg_get_functiondef(r[1]::regprocedure);
    if (length(d) - length(replace(d, r[2], ''))) / length(r[2]) <> 1 then raise exception '4037: % has changed near: %', r[1], left(r[2], 60); end if;
    if not exists (select 1 from public._functions_before where migration = 4037 and signature = r[1]) then insert into public._functions_before (migration, signature, body) values (4037, r[1], d); end if;
    if r[1] = 'public.sales_yet_to_make()' or r[1] = 'public._kl_to_invoice(uuid,uuid)' then set local check_function_bodies = off; end if;
    execute replace(d, r[2], r[3]);
  end loop;
end $x$;
set local check_function_bodies = on;

-- which of freight and local have a live proforma on this booking
create or replace function public._proforma_parts(p_booking uuid) returns jsonb language sql stable security definer set search_path to 'public' as $f$
  select coalesce(jsonb_agg(distinct k), '[]'::jsonb) from public.invoices i cross join lateral unnest(case when public.is_rks_tenant(i.tenant_id) then public._rks_invoice_kinds(i.id) else public._kl_invoice_kinds(i.id) end) k
   where (i.booking_id = p_booking or i.ff_shipment_id = p_booking) and i.type = 'AR' and i.doc_kind = 'Proforma' and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false)
     and coalesce(i.status, '') not in ('Cancelled', 'Void') and k in ('freight', 'local') $f$;
revoke all on function public._proforma_parts(uuid) from public, anon, authenticated;
grant execute on function public._proforma_parts(uuid) to service_role;

-- the proformas of the bookings that rks_unbilled() lists, for the same people: whose move it is. old: from the system before, which counts as paid and needs no approval
create or replace function public.unbilled_proformas() returns table(booking_id uuid, invoice_id uuid, ref text, parts text[], state text) language sql stable security definer set search_path to 'public' as $f$
  select u.booking_id, i.id, coalesce(i.erp_ref, i.invoice_no)::text, k.k,
         case when not coalesce(i.made_in_erp, false) then 'old' when a.status = 'Waiting' then 'waiting' when a.status = 'Rejected' then 'rejected' when public._rks_appr_on(i.tenant_id, 'Proforma') and not public._rks_appr_ok(i.id, 'Proforma') then 'draft' else 'approved' end
    from public.rks_unbilled() u join public.invoices i on (i.booking_id = u.booking_id or i.ff_shipment_id = u.booking_id) and i.tenant_id = public.auth_tenant_id()
    cross join lateral (select case when public.is_rks_tenant(i.tenant_id) then public._rks_invoice_kinds(i.id) else public._kl_invoice_kinds(i.id) end k) k
    left join lateral (select x.status from public.rks_invoice_approvals x where x.invoice_id = i.id order by x.sent_at desc limit 1) a on true
   where u.proforma and i.type = 'AR' and i.doc_kind = 'Proforma' and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false) and coalesce(i.status, '') not in ('Cancelled', 'Void') $f$;
revoke all on function public.unbilled_proformas() from public, anon;
grant execute on function public.unbilled_proformas() to authenticated, service_role;

-- a notice "needs your approval" is read once there is nothing left to approve: for everybody when the request is decided or taken back, for the person who approved when it moves on to the next one
create or replace function public.tg_approval_notices_read() returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin
  if tg_table_name = 'rks_invoice_approval_steps' then
    update public.notifications n set read_at = now() where n.type = 'invoice_approval' and n.read_at is null and n.user_id = new.decided_by and n.link = '/invoice-approvals?open=' || new.approval_id;
  elsif tg_table_name = 'rks_invoice_approvals' then
    if new.status <> 'Waiting' and new.status is distinct from old.status then
      update public.notifications n set read_at = now() where n.tenant_id = new.tenant_id and n.type = 'invoice_approval' and n.read_at is null and n.title like '%needs your approval' and n.link = '/invoice-approvals?open=' || new.id;
    end if;
  elsif old.status = 'Pending' and new.status <> 'Pending' then
    update public.notifications n set read_at = now() where n.tenant_id = new.tenant_id and n.type = 'approval_waiting' and n.title = 'Approval waiting' and n.read_at is null
       and (n.link = '/bl-approvals?open=' || new.id or n.body = coalesce(new.summary, new.entity_type) || ' · asked by ' || coalesce(new.requested_by, 'someone')
         and not exists (select 1 from public.approvals o where o.tenant_id = new.tenant_id and o.id <> new.id and o.status = 'Pending' and o.entity_type = new.entity_type and o.summary is not distinct from new.summary and o.requested_by is not distinct from new.requested_by));
  end if;
  return null;
end $f$;
revoke all on function public.tg_approval_notices_read() from public, anon, authenticated;
create trigger zz_approval_notices_read after insert on public.rks_invoice_approval_steps for each row execute function public.tg_approval_notices_read();
create trigger zz_approval_notices_read after update of status on public.rks_invoice_approvals for each row execute function public.tg_approval_notices_read();
create trigger zz_approval_notices_read after update of status on public.approvals for each row execute function public.tg_approval_notices_read();
-- the notices already there whose request is decided
update public.notifications n set read_at = now() from public.rks_invoice_approvals a
 where n.type = 'invoice_approval' and n.read_at is null and n.title like '%needs your approval' and a.tenant_id = n.tenant_id and a.status <> 'Waiting' and n.link = '/invoice-approvals?open=' || a.id;
update public.notifications n set read_at = now() from public.approvals a
 where n.type = 'approval_waiting' and n.title = 'Approval waiting' and n.read_at is null and a.tenant_id = n.tenant_id and a.status <> 'Pending'
   and (n.link = '/bl-approvals?open=' || a.id or n.body = coalesce(a.summary, a.entity_type) || ' · asked by ' || coalesce(a.requested_by, 'someone')
     and not exists (select 1 from public.approvals o where o.tenant_id = a.tenant_id and o.status = 'Pending' and coalesce(o.summary, o.entity_type) = coalesce(a.summary, a.entity_type) and o.requested_by is not distinct from a.requested_by));

-- the open bookings that go on to an ICD: a step whose dates are all in ticks itself, as it does when a date is saved; nothing is unticked here
do $s$ declare r record; begin
  for r in select s.id, f.field from public.ff_shipments s cross join (values ('fpod_in_on'), ('fpod_out_on')) f(field)
            where s.booking_type = 'Import' and s.deleted_at is null and not coalesce(s.lc_closed, false) and s.closed_at is null and coalesce(s.workflow_status, '') <> 'Cancelled'
              and public.ff_fpod_differs(s.fpod, s.destination, s.fpod_port_id, s.destination_port_id) order by s.id, f.field loop
    if exists (select 1 from public.ff_containers c where c.ff_shipment_id = r.id) and not exists (select 1 from public.ff_containers c where c.ff_shipment_id = r.id and case r.field when 'fpod_in_on' then c.fpod_in_on else c.fpod_out_on end is null) then
      perform public.ff_container_steps_sync(r.id, r.field);
    else perform public.ff_recompute_lifecycle(r.id); end if;
  end loop;
end $s$;
insert into public._functions_before (migration, signature, body) values (4037, '(done)', 'select 1');
notify pgrst, 'reload schema';
