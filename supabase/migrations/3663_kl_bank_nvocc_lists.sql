-- A second run stops here and changes nothing; 3663_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3663 and signature = '(done)') then raise exception '3663 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3663 Bank matching on NVOCC bookings, the lists (D2). Switch: bank_nvocc. The NVOCC booking number stands in matches, suggestions, searches and open bills; the booking lists its matches.
-- An answer with a booking number and no booking_id is an NVOCC booking: the screen opens it there. RKS and Fedrex answers do not change.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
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

-- searching a booking by hand: NVOCC bookings by number, House BL or line's BL, with their open bills
create or replace function public._bank_nv_search(p_tenant uuid, p_q text) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select case when not public._kl_feature(p_tenant, 'bank_nvocc') then '[]'::jsonb else coalesce((select jsonb_agg(q.x order by q.ref desc) from (
    select b.booking_ref ref, jsonb_build_object('booking_id', b.id, 'booking_ref', b.booking_ref, 'hbl_no', b.hbl_no, 'mbl_no', b.mbl_no, 'nv', true, 'bills', coalesce((select jsonb_agg(z.j order by z.j ->> 'date') from (
        select jsonb_build_object('bill_source', 'erp', 'bill_ref', v.id::text, 'doc_no', coalesce(nullif(v.vendor_invoice_no, ''), nullif(v.bill_no, ''), '—'), 'party', v.vendor_name, 'date', v.bill_date, 'total', round(coalesce(v.amount_inr, v.amount), 2)) j
          from public.vendor_bills v where v.tenant_id = p_tenant and v.booking_id = b.id and coalesce(v.status, '') <> 'Rejected'
        union all
        select jsonb_build_object('bill_source', 'zoho', 'bill_ref', k.zoho_id, 'doc_no', coalesce(nullif(k.number, ''), k.zoho_id), 'party', k.party_name, 'date', k.doc_date, 'total', round(k.total * case when coalesce(nullif(k.currency, ''), 'INR') = 'INR' then 1 else coalesce(nullif(k.exchange_rate, 0), 1) end, 2))
          from public.zoho_books_docs k where k.tenant_id = p_tenant and k.kind = 'bill' and k.removed_at is null and k.status not in ('void', 'draft') and exists (select 1 from public.sales_purchase_docs d where d.zoho_bill_id = k.zoho_id and d.booking_id = b.id and d.removed_at is null)
        union all -- a vendor invoice uploaded on the booking and not tied to a Zoho bill
        select jsonb_build_object('bill_source', 'doc', 'bill_ref', d.id::text, 'doc_no', coalesce(d.vendor_invoice_no, d.file_name), 'party', d.vendor, 'date', d.inv_date, 'total', case when coalesce(d.inv_currency, 'INR') = 'INR' then d.inv_total - u.used end)
          from public.sales_purchase_docs d cross join lateral (select coalesce(sum(l.amount), 0) used from public.bank_txn_links l where l.purchase_doc_id = d.id and l.removed_at is null) u
         where d.booking_id = b.id and d.removed_at is null and d.confirmed_at is not null and d.zoho_bill_id is null and (d.inv_total is null and u.used = 0 or d.inv_total - u.used > 0.005)) z), '[]'::jsonb)) x
      from public.bookings b
     where b.tenant_id = p_tenant and b.module = 'nvocc' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
       and (public._bank_norm(b.booking_ref) like '%' || p_q || '%' or public._bank_norm(b.hbl_no) like '%' || p_q || '%' or public._bank_norm(b.mbl_no) like '%' || p_q || '%'
            or exists (select 1 from public.bls h where h.booking_id = b.id and h.cancelled_at is null and (public._bank_norm(h.bl_number) like '%' || p_q || '%' or public._bank_norm(h.mbl_number) like '%' || p_q || '%')))
     order by b.booking_ref desc limit 15) q), '[]'::jsonb) end $$;
revoke all on function public._bank_nv_search(uuid, text) from public, anon, authenticated;
select pg_temp.swap(3663, 'public.bank_booking_search(text)', $a$order by s.ref desc limit 15) q), '[]'::jsonb);$a$, $b$order by s.ref desc limit 15) q), '[]'::jsonb) || public._bank_nv_search(v_t, v_q); -- 3663$b$);

select pg_temp.swap(3663, 'public.bank_match_state(date)', $a$'booking_ref', s.ref,$a$, $b$'booking_ref', coalesce(s.ref, (select b.booking_ref from public.bookings b where b.id = k.nv_booking_id)),$b$);
select pg_temp.swap(3663, 'public.bank_links_for_booking(uuid)', $a$k.booking_id = p_booking or$a$, $b$k.booking_id = p_booking or k.nv_booking_id = p_booking or$b$);

select pg_temp.swap(3663, 'public.bank_invoice_search(text,text)', $a$'booking_ref', s.ref,$a$, $b$'booking_ref', coalesce(s.ref, b.booking_ref),$b$);
select pg_temp.swap(3663, 'public.bank_invoice_search(text,text)', $a$left join public.ff_shipments s on s.id = i.ff_shipment_id
$a$, $b$left join public.ff_shipments s on s.id = i.ff_shipment_id left join public.bookings b on i.ff_shipment_id is null and b.id = i.booking_id and (select public._kl_feature(v_t, 'bank_nvocc'))
$b$);
select pg_temp.swap(3663, 'public.bank_invoice_search(text,text)', $a$or public._bank_norm(s.hbl_no) like '%' || v_q || '%'))$a$, $b$or public._bank_norm(s.hbl_no) like '%' || v_q || '%' or public._bank_norm(b.booking_ref) like '%' || v_q || '%' or public._bank_norm(b.hbl_no) like '%' || v_q || '%'))$b$);

select pg_temp.swap(3663, 'public.bank_open_docs(text,text)', $a$'date', z.d, 'booking_ref', s.ref,$a$, $b$'date', z.d, 'booking_ref', coalesce(s.ref, z.nvref),$b$);
select pg_temp.swap(3663, 'public.bank_open_docs(text,text)', $a$v.ff_shipment_id ff, v.paid_at is not null settled$a$, $b$v.ff_shipment_id ff, v.paid_at is not null settled, case when (select public._kl_feature(v_t, 'bank_nvocc')) then (select b.booking_ref from public.bookings b where b.id = v.booking_id) end nvref$b$);
select pg_temp.swap(3663, 'public.bank_open_docs(text,text)', $a$d.ff_shipment_id, d.status = 'paid'$a$, $b$d.ff_shipment_id, d.status = 'paid', case when (select public._kl_feature(v_t, 'bank_nvocc')) then (select b.booking_ref from public.sales_purchase_docs p join public.bookings b on b.id = p.booking_id where p.tenant_id = v_t and p.zoho_bill_id = d.zoho_id and p.removed_at is null limit 1) end$b$);
select pg_temp.swap(3663, 'public.bank_open_docs(text,text)', $a$or public._bank_norm(s.mbl_no) like '%' || v_n || '%')) end$a$, $b$or public._bank_norm(s.mbl_no) like '%' || v_n || '%' or public._bank_norm(z.nvref) like '%' || v_n || '%')) end$b$);

select pg_temp.swaps(3663, 'public._bank_suggest(uuid,text[],uuid,integer,integer)',
  $a$i.ff_shipment_id, s.ref as bref,
           public._bank_norm(s.ref) as bref_n, public._bank_norm(s.hbl_no) as hbl_n,$a$, $b$i.ff_shipment_id, coalesce(s.ref, nb.booking_ref) as bref,
           public._bank_norm(coalesce(s.ref, nb.booking_ref)) as bref_n, public._bank_norm(coalesce(s.hbl_no, nb.hbl_no)) as hbl_n,$b$,
  $a$from public.invoices i left join public.ff_shipments s on s.id = i.ff_shipment_id
$a$, $b$from public.invoices i left join public.ff_shipments s on s.id = i.ff_shipment_id left join public.bookings nb on i.ff_shipment_id is null and nb.id = i.booking_id and (select public._kl_feature(p_tenant, 'bank_nvocc'))
$b$,
  $a$public._bank_name_key(z.party_name) as pkey
$a$, $b$public._bank_name_key(z.party_name) as pkey,
           case when (select public._kl_feature(p_tenant, 'bank_nvocc')) then (select k.booking_ref from public.sales_purchase_docs d join public.bookings k on k.id = d.booking_id where d.tenant_id = p_tenant and d.zoho_bill_id = z.zoho_id and d.removed_at is null limit 1) end as nvref
$b$,
  $a$public._bank_name_key(v.vendor_name)
$a$, $b$public._bank_name_key(v.vendor_name), case when (select public._kl_feature(p_tenant, 'bank_nvocc')) then (select k.booking_ref from public.bookings k where k.id = v.booking_id) end
$b$,
  $a$b.ff_shipment_id, s.ref, b.open,$a$, $b$b.ff_shipment_id, coalesce(s.ref, b.nvref), b.open,$b$);
select pg_temp.swap(3663, 'public.link_suggestions()', $a$z.status, f.ref
$a$, $b$z.status, coalesce(f.ref, case when public._kl_feature(v_t, 'bank_nvocc') then (select b.booking_ref from public.bookings b where b.id = d.booking_id) end) ref
$b$);

insert into public._functions_before (migration, signature, body) values (3663, '(done)', 'select 1');
notify pgrst, 'reload schema';
