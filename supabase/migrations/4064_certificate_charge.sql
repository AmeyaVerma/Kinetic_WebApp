-- 4064 (kr/116, siddharth, 30 Dec 2026: "if freight certificate is made, freight certificate charges have to be included in any local invoice, or any invoice, not set yet, vary per customer").
-- RKS and Kinetic, freight forwarding and NVOCC. Once a freight certificate is on a booking (issued here or uploaded), its charge has to be on an invoice of that booking:
-- a local proforma without it is not sent for approval while no other invoice has it, and the booking does not close. The amount is typed for each customer; there is no standard one.
-- Also: a certificate issued for an NVOCC booking counts as in on its list of missing papers; before, only an uploaded one did.
-- Invoices made already are not touched. After 4062. Undo: 4064_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4064) then raise exception '4064 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4062) then raise exception 'Run 4062 first. Nothing was changed.'; end if;
end $g$;
create function pg_temp.swap(s text, a text, b text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '4064: % has changed. Nothing was changed.', s; end if;
  insert into public._functions_before (migration, signature, body) values (4064, s, d);
  execute replace(d, a, b);
end $f$;

create function public._is_cert_line(p text) returns boolean language sql immutable set search_path = '' as $f$ select coalesce(p, '') ~* 'freight\s*cert' $f$;

create function public._cert_made(p_ff uuid, p_booking uuid) returns boolean language sql stable security definer set search_path = '' as $f$
  select p_ff is not null and exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'FREIGHT_CERT' and d.deleted_at is null)
      or p_ff is null and (exists (select 1 from public.document_versions v where v.booking_id = p_booking and v.doc_type = 'freight_cert')
        or exists (select 1 from public.booking_documents d where d.booking_id = p_booking and d.doc_type = 'Freight Certificate' and d.removed_at is null and d.storage_path is not null)) $f$;

-- the invoice that has the charge, with an amount; a draft proforma counts, a cancelled one does not
create function public._cert_charged(p_ff uuid, p_booking uuid, p_not uuid default null) returns text language sql stable security definer set search_path = '' as $f$
  select coalesce(i.erp_ref, i.invoice_no, 'a draft') from public.invoices i
   where (p_ff is not null and i.ff_shipment_id = p_ff or p_ff is null and i.booking_id = p_booking and i.ff_shipment_id is null) and i.id is distinct from p_not
     and i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and coalesce(i.doc_kind, 'Proforma') in ('Proforma', 'Tax Invoice', 'Debit Note')
     and exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and public._is_cert_line(l.particulars) and l.qty * l.rate > 0)
   order by i.doc_kind = 'Tax Invoice' desc, i.created_at limit 1 $f$;

create function public._cert_owed(p_ff uuid, p_booking uuid) returns boolean language sql stable security definer set search_path = '' as $f$
  select public._cert_made(p_ff, p_booking) and public._cert_charged(p_ff, p_booking) is null $f$;

-- for the invoice and the Documents row. What the customer paid last time only for whoever prepares invoices
create function public.cert_charge_state(p_ff uuid default null, p_booking uuid default null, p_party uuid default null, p_invoice uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare v_t uuid := public.auth_tenant_id(); v_last jsonb;
begin
  if v_t is null or public._portal_fenced() or not exists (select 1 from public.tenants t where t.id = v_t and t.company_kind in ('rks', 'kinetic')) then return null; end if;
  if not (exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = v_t) or p_ff is null and exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = v_t)) then return null; end if;
  if p_party is not null and public.acc_gate_any(array['acc.invoice.create.use', 'acc.invoice.edit.use', 'rb.invoicing.use'], false) then
    select jsonb_build_object('rate', l.rate, 'currency', l.currency, 'no', coalesce(i.erp_ref, i.invoice_no), 'on', i.invoice_date) into v_last
      from public.invoices i join public.invoice_lines l on l.invoice_id = i.id
     where i.tenant_id = v_t and i.party_id = p_party and i.id is distinct from p_invoice and i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void')
       and i.doc_kind in ('Proforma', 'Tax Invoice') and public._is_cert_line(l.particulars) and l.rate > 0 order by i.invoice_date desc, i.created_at desc limit 1;
  end if;
  return jsonb_build_object('made', public._cert_made(p_ff, p_booking), 'on', public._cert_charged(p_ff, p_booking, p_invoice), 'last', v_last);
end $f$;

create function public._cert_charge_check(p_invoice uuid) returns void language plpgsql stable security definer set search_path = '' as $f$
declare i public.invoices%rowtype;
begin
  select * into i from public.invoices where id = p_invoice;
  if i.type <> 'AR' or i.doc_kind <> 'Proforma' or coalesce(i.ff_shipment_id, i.booking_id) is null or not exists (select 1 from public.tenants t where t.id = i.tenant_id and t.company_kind in ('rks', 'kinetic')) then return; end if;
  if exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and public._is_cert_line(l.particulars) and l.qty * l.rate <= 0) then
    raise exception 'The freight certificate charge has no amount. Type what this customer pays for it.' using errcode = 'restrict_violation'; end if;
  if coalesce(i.bill_type, public._invoice_bill_type(i.id)) in ('local', 'additional_local') and public._cert_owed(i.ff_shipment_id, i.booking_id) then
    raise exception 'A freight certificate was made for this booking and its charge is on no invoice yet. Add the freight certificate charge to this invoice, with what this customer pays.' using errcode = 'restrict_violation'; end if;
end $f$;
revoke all on function public._is_cert_line(text), public._cert_made(uuid, uuid), public._cert_charged(uuid, uuid, uuid), public._cert_owed(uuid, uuid), public._cert_charge_check(uuid), public.cert_charge_state(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.cert_charge_state(uuid, uuid, uuid, uuid) to authenticated;

select pg_temp.swap('public.rks_invoice_approval_send(uuid,text,text)', 'if v_kind = ''Proforma'' then perform public._freight_sell_check(i.id); end if; -- 4052',
  'if v_kind = ''Proforma'' then perform public._freight_sell_check(i.id); perform public._cert_charge_check(i.id); end if; -- 4052, 4064');
select pg_temp.swap('public.rks_close_blockers(uuid)', 'return v || public._ff_close_unbilled(p_ff); -- 4054',
  'return v || public._ff_close_unbilled(p_ff) || case when public._cert_owed(p_ff, null) then array[''the freight certificate charge is on no invoice''] else ''{}''::text[] end; -- 4054, 4064');
select pg_temp.swap('public._kl_close_state(uuid)', 'if not public._purchase_in(null, p_booking) then', 'if public._cert_owed(null, p_booking) then blockers := blockers || ''the freight certificate charge is on no invoice''::text; end if; -- 4064
  if not public._purchase_in(null, p_booking) then');
select pg_temp.swap('public._kl_docs_missing(uuid,uuid)', 'when ''FREIGHT_CERT'' then ''Freight Certificate'' = any(up)',
  'when ''FREIGHT_CERT'' then ''Freight Certificate'' = any(up) or exists (select 1 from public.document_versions v where v.booking_id = p_booking and v.doc_type = ''freight_cert'')');

-- Kinetic had no "Freight certificate" in its Invoice items: added as RKS has it (same SAC and GST), without a rate
set local session_replication_role = replica;
insert into public.invoice_items (tenant_id, item_code, name, item_group, sac_hsn, applies_to, gst_rate, taxable, default_uom, default_currency, default_rate, usage, review_notes)
select k.id, 'ITM-4064', r.name, r.item_group, r.sac_hsn, r.applies_to, r.gst_rate, r.taxable, r.default_uom, r.default_currency, 0, r.usage, 'Added by 4064, as at RKS.'
  from public.tenants k, public.tenants t join public.invoice_items r on r.tenant_id = t.id and upper(r.name) = 'FREIGHT CERTIFICATE' and r.active
 where k.company_kind = 'kinetic' and t.company_kind = 'rks' and not exists (select 1 from public.invoice_items i where i.tenant_id = k.id and i.name ilike 'freight certificate%') limit 1;
set local session_replication_role = origin;

insert into public._functions_before (migration, signature, body) values (4064, '(done)', 'select 1');
notify pgrst, 'reload schema';
