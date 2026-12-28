-- 4016 · The DO goes once the freight invoice and the main local invoice are paid; additional local invoices can be paid later (Siddharth, 28 Dec). RKS, Kinetic freight and Kinetic NVOCC.
-- An additional local invoice: the type "Additional local invoice" is chosen on it; or no type was kept (made before the type existed) and the booking had a local invoice before it.
-- Never one: an invoice with ocean, sea or air freight on it, and at Kinetic one of detention, demurrage, damage or repair only. An additional one alone does not count as "the local invoice is made".
-- Only the DO changes. The House BL at Kinetic NVOCC, closing a booking, what the customer owes and the accounts lists still count every invoice.
-- Undo: 4016_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4016 and signature = '(done)') then raise exception '4016 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s';
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> 1 then raise exception '% is not as expected (% times) near: %', p_fn, n, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (4016, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

-- a sales invoice that stands on a booking and bills local charges
create function public._do_local_bill(p_inv uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select coalesce((select i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.document_request_id is null
      and (i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') <> 'Draft' or i.doc_kind = 'Proforma' and i.made_in_erp) and public._invoice_bill_type(i.id) = 'local'
      and not exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* '\m(ocean|sea|air) ?freight' and l.particulars !~* 'certificate')
      and not (public.kl_tenant(i.tenant_id) and coalesce((select bool_and(l.particulars ~* '(detention|demurrage|damage|repair)') from public.invoice_lines l where l.invoice_id = i.id), false))
    from public.invoices i where i.id = p_inv), false) $f$;
-- terminal handling is what a main local invoice always has
create function public._do_has_thc(p_inv uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select exists (select 1 from public.invoice_lines l where l.invoice_id = p_inv and l.particulars ~* '(terminal handling|\m[do]?thc\M)') $f$;
-- an additional local invoice: typed so; or, on the older ones without a type, one without terminal handling where another invoice is the main one (typed Local, with terminal handling, or made before it)
create function public._do_extra_local(p_inv uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select coalesce((select public._do_local_bill(i.id) and (i.bill_type = 'additional_local' or i.bill_type is null and not public._do_has_thc(i.id) and exists (select 1 from public.invoices e
      where e.tenant_id = i.tenant_id and (e.ff_shipment_id = i.ff_shipment_id or e.booking_id = i.booking_id) and e.bill_type is distinct from 'additional_local' and e.id <> i.id and (e.bill_type = 'local' or (e.created_at, e.id) < (i.created_at, i.id) or public._do_has_thc(e.id)) and public._do_local_bill(e.id)))
    from public.invoices i where i.id = p_inv), false) $f$;
-- the additional ones of a freight booking that are still to be paid, by number; null when there is none
create function public._do_extra_open(p_ff uuid) returns text language sql stable security definer set search_path to 'public' as $f$
  select string_agg(coalesce(i.erp_ref, i.invoice_no, 'an invoice'), ', ' order by i.invoice_date, coalesce(i.erp_ref, i.invoice_no)) from public.invoices i
   where i.ff_shipment_id = p_ff and i.type = 'AR' and i.deleted_at is null and coalesce(i.status, '') <> 'Paid' and coalesce(i.zoho_status, '') <> 'Paid' and public._invoice_balance(i.id) > 0.005 and public._do_extra_local(i.id) $f$;
revoke all on function public._do_local_bill(uuid), public._do_has_thc(uuid), public._do_extra_local(uuid), public._do_extra_open(uuid) from public, anon, authenticated;

-- freight bookings, both companies
select pg_temp.swap('public._rks_sales_missing(uuid)', 'where i.ff_shipment_id = p_ff and i.type = ''AR'' and i.deleted_at is null', 'where i.ff_shipment_id = p_ff and i.type = ''AR'' and i.deleted_at is null and not public._do_extra_local(i.id)');
select pg_temp.swap('public._rks_do_block_reason(uuid)', 'where i.tenant_id = v_t and i.ff_shipment_id = p_ff and i.type = ''AR'' and i.deleted_at is null', 'where i.tenant_id = v_t and i.ff_shipment_id = p_ff and i.type = ''AR'' and i.deleted_at is null and not public._do_extra_local(i.id) -- 4016');
select pg_temp.swap('public._rks_do_block_reason(uuid)', 'from public._rks_do_credits_waiting(p_ff);', 'from public._rks_do_credits_waiting(p_ff) w where not public._do_extra_local((select n.against_invoice_id from public.invoices n where n.id = w.note_id));');
-- Kinetic NVOCC: the row stays for the House BL
select pg_temp.swap('public._kl_release_rows(uuid)', 'public._kl_invoice_kinds(i.id) kinds,', 'public._kl_invoice_kinds(i.id) kinds, public._do_extra_local(i.id) extra,');
select pg_temp.swap('public._kl_release_rows(uuid)', 'where doc_kind <> ''Debit Note'' and worth)', 'where doc_kind <> ''Debit Note'' and worth and not extra)');
select pg_temp.swap('public._kl_release_rows(uuid)', 'select 4, ''inv:'' || i.id, ''money'', true, true, i.paid,', 'select 4, ''inv:'' || i.id, ''money'', true, not i.extra, i.paid,');
select pg_temp.swap('public._kl_release_rows(uuid)', 'select 5, ''note:'' || n.id, ''money'', true, true, false,', 'select 5, ''note:'' || n.id, ''money'', true, not i.extra, false,');

-- the words around it: "paid in full" is said only when it is
select pg_temp.swap('public._rks_mng_documents(uuid,date)', $a$': DO received, every invoice paid, DO not released yet', case when d.gone > 0 then public._rks_mng_n(d.gone, 'container') || case when d.gone = 1 then ' has' else ' have' end || ' already gone out.' end,$a$,
  $b$': DO received, freight and local invoices paid, DO not released yet', nullif(concat_ws(' ', 'Additional invoice still to be paid: ' || public._do_extra_open(d.id) || '.', case when d.gone > 0 then public._rks_mng_n(d.gone, 'container') || case when d.gone = 1 then ' has' else ' have' end || ' already gone out.' end), ''),$b$);
select pg_temp.swap('public.rks_delivery_orders()', '''credit_wait'', w.why like ''%credit note%'',', '''credit_wait'', w.why like ''%credit note%'', ''extra_open'', public._do_extra_open(f.id),');
select pg_temp.swap('public.rks_delivery_orders()', 'and i.doc_kind = ''Proforma'' and i.made_in_erp and coalesce(i.status, '''') not in (''Cancelled'', ''Void'', ''Paid'')) q) a;', 'and i.doc_kind = ''Proforma'' and i.made_in_erp and coalesce(i.status, '''') not in (''Cancelled'', ''Void'', ''Paid'') and not public._do_extra_local(i.id)) q) a;');
select pg_temp.swap('public._tell_next_move(uuid)', '''Customer has paid in full, the DO can go: '' || s.ref', 'case when public._do_extra_open(p_ff) is null then ''Customer has paid in full'' else ''Freight and local invoices are paid'' end || '', the DO can go: '' || s.ref');
select pg_temp.swap('public._tell_next_move(uuid)', 'title like ''Customer has paid in full%''', '(title like ''Customer has paid in full%'' or title like ''Freight and local invoices are paid%'')');
select pg_temp.swap('public._kl_next_facts(uuid)', 'case when x.passed then ''The DO can go: '' else', 'case when x.passed then ''The DO can go: '' when exists (select 1 from r where not r.ok and r.key like ''inv:%'') then ''Freight and local invoices are paid, the DO can go: '' else');

insert into public._functions_before (migration, signature, body) values (4016, '(done)', 'select 1');
notify pgrst, 'reload schema';
