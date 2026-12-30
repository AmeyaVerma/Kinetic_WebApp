-- 4056 · The TDS declaration is never needed first, is due 3 days after the Tax Invoice, and is checked against the invoice (Siddharth, 30 Dec). RKS and Kinetic.
--   "make the tds certificate not mandatory as without tax invoice customer cannot give TDS certificate" · "if a TDS certificate isn't received in 3 days of issuing a tax invoice, the next
--   booking's proforma can be made and sent but tax invoice wont be made" · "crosscheck all tds certificates with the format given and the invoice details".
-- 1. A payment and that invoice's own Tax Invoice wait for no declaration (as since 3220). Nothing new asks for it.
-- 2. When a customer cut TDS on a Tax Invoice and its declaration is not in by the third day after the Tax Invoice was made, create_tax_invoice refuses the Tax Invoice on that customer's OTHER
--    bookings and names what is waited for. Their proformas are made and sent as always. The right declaration lets it go at once; no other way round. The same customer = same party, or same PAN.
-- 3. A declaration that is our format is also compared with the invoice it names: number, date, company name, PAN, TDS %, net, TDS, total and paid amounts. One that differs is refused with what
--    differs. tds_letter_checks keeps which invoices each file answers for, so one invoice's declaration no longer counts for another invoice on the same booking.
-- Undo: 4056_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4056 and signature = '(done)') then raise exception '4056 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s';
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> 1 then raise exception '% is not as expected (% times) near: %', p_fn, n, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (4056, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

alter table public.tds_letter_checks add column for_invoices uuid[] not null default '{}', add column read jsonb;
comment on column public.tds_letter_checks.for_invoices is '4056: the invoices this file is the TDS declaration of, once it passed.';
comment on column public.tds_letter_checks.read is '4056: what was read on the declaration: amounts, %, date.';
create index tds_letter_checks_for on public.tds_letter_checks using gin (for_invoices) where ok;

-- ---------- reading the values
-- an amount as typed: "INR 4,20,467.00". A scan that drops the point gives two readings, both are looked at
create function public._tds_amounts(p text) returns numeric[] language plpgsql immutable set search_path = '' as $f$
declare s text := translate(regexp_replace(upper(coalesce(p, '')), '(INR|USD|EUR|AED|RS\.?|₹|\$)', ' ', 'g'), 'OQIL|', '00111'); m text; d text;
begin
  m := substring(s from '[0-9][0-9,. ]*'); if m is null then return '{}'; end if;
  m := btrim(m, ' ,.'); d := regexp_replace(m, '[^0-9]', '', 'g');
  if length(d) > 15 then return '{}'; end if;
  if m ~ '[.] ?[0-9]{1,2}$' then return array[(regexp_replace(regexp_replace(m, '[.] ?[0-9]{1,2}$', ''), '[^0-9]', '', 'g') || '.' || substring(m from '[.] ?([0-9]{1,2})$'))::numeric]; end if;
  if m ~ '[ ,][0-9]{2}$' then return array[d::numeric, d::numeric / 100]; end if;
  return array[d::numeric];
end $f$;
create function public._tds_near(p_read numeric[], p_want numeric, p_by numeric) returns boolean language sql immutable set search_path = '' as $f$
  select p_want is not null and exists (select 1 from unnest(p_read) x where abs(x - p_want) <= p_by) $f$;
-- a date in any usual way of writing it
create function public._tds_date_on(p text, p_day date) returns boolean language sql immutable set search_path = '' as $f$
  select exists (select 1 from unnest(array['DDMMYYYY', 'FMDDFMMMYYYY', 'DDMONYYYY', 'FMDDMONYYYY', 'DDFMMONTHYYYY', 'FMDDMONTHYYYY', 'DDMMYY', 'DDMONYY', 'YYYYMMDD', 'MONDDYYYY']) k
    where strpos(public._tds_fold(regexp_replace(upper(coalesce(p, '')), '([0-9])(ST|ND|RD|TH)\M', '\1', 'g')), public._tds_fold(to_char(p_day, k))) > 0) $f$;

-- ---------- the paper against the invoices here. Null p_party for staff; a customer's own login is compared with its own invoices
create function public._tds_letter_against(p_kind text, p_text text, p_tenant uuid, p_ff uuid, p_booking uuid, p_invoice uuid, p_party uuid) returns jsonb
language plpgsql stable security definer set search_path = 'public' as $f$
declare t text := regexp_replace(upper(coalesce(p_text, '')), '\s+', ' ', 'g'); sg text; ids uuid[]; nos text; v_pan text; v_names text[]; v_date date; v_dates int;
  net numeric; tot numeric; tds numeric; fx numeric; cur text; r_net numeric[]; r_tds numeric[]; r_tot numeric[]; r_paid numeric[]; pct numeric; off text[] := '{}'; v_read jsonb; v_from date; v_to date; v_us text; v_uspan text; m text[];
  g constant text := '[^A-Z0-9]*';
  say constant text := 'FM99,99,99,99,990.00';
begin
  if p_kind = 'certificate' then -- Form 16A: this customer's (checked before), ours, and for the quarter the TDS was cut in
    select public._tds_letter_name(c.legal_name), substr(c.gstin, 3, 10) into v_us, v_uspan from public.company_settings c where c.tenant_id = p_tenant;
    if strpos(public._tds_fold(t), public._tds_fold(v_us)) = 0 and (v_uspan is null or strpos(public._tds_fold(t), public._tds_fold(v_uspan)) = 0) then
      return jsonb_build_object('ok', false, 'kind', 'not-us', 'why', 'This TDS certificate is not made out to us: our name and PAN are not on it.'); end if;
    m := regexp_match(t, '([0-3]?[0-9])[-/ .]([A-Z]{3}|[01]?[0-9])[-/ .](20[0-9]{2}) ?(?:TO|-) ?([0-3]?[0-9])[-/ .]([A-Z]{3}|[01]?[0-9])[-/ .](20[0-9]{2})');
    if m is not null then begin v_from := (m[1] || '-' || m[2] || '-' || m[3])::date; v_to := (m[4] || '-' || m[5] || '-' || m[6])::date; exception when others then v_from := null; v_to := null; end; end if;
    select array_agg(i.id), string_agg(i.invoice_no, ', ') into ids, nos from public._tds_letter_invoices(p_tenant, p_ff, p_booking, p_invoice, p_party) i
     where exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null and r.tds_amount > 0 and (v_from is null or r.received_on between v_from and v_to));
    if v_from is not null and ids is null and exists (select 1 from public._tds_letter_invoices(p_tenant, p_ff, p_booking, p_invoice, p_party) i join public.invoice_receipts r on r.invoice_id = i.id and r.voided_at is null and r.tds_amount > 0) then
      return jsonb_build_object('ok', false, 'kind', 'mismatch', 'why', 'This TDS certificate is for ' || to_char(v_from, 'DD Mon YYYY') || ' to ' || to_char(v_to, 'DD Mon YYYY') || '. The TDS here was cut outside those dates.'); end if;
    return jsonb_build_object('ok', true, 'for', to_jsonb(coalesce(ids, '{}')), 'read', jsonb_build_object('from', v_from, 'to', v_to));
  end if;

  sg := substring(t from 'AGAINST' || g || 'INVOICE(.*?)NET' || g || 'AMOUNT');
  if sg is null then sg := substring(regexp_replace(t, '([A-Z])0([A-Z])', '\1O\2', 'g') from 'AGAINST' || g || 'INVOICE(.*?)NET' || g || 'AMOUNT'); end if;
  select array_agg(i.id), string_agg(coalesce(i.zoho_invoice_number, i.erp_ref, i.invoice_no), ' + ' order by i.invoice_no), sum(i.subtotal), sum(coalesce(i.grand_total, i.total_inr)), sum(coalesce(r.tds, 0)), min(i.currency),
         min(case when coalesce(i.grand_total, 0) > 0 and coalesce(i.total_inr, 0) > 0 then i.total_inr / i.grand_total else 1 end), min(i.invoice_date), count(distinct i.invoice_date), min(coalesce(p.pan, substr(p.gstin, 3, 10))),
         array_agg(public._tds_letter_name(coalesce(p.legal_name, i.party_name))) || array_agg(public._tds_letter_name(i.party_name)) || array_agg(public._tds_letter_name(p.display_name))
    into ids, nos, net, tot, tds, cur, fx, v_date, v_dates, v_pan, v_names
    from public._tds_letter_invoices(p_tenant, p_ff, p_booking, p_invoice, p_party) i left join public.parties p on p.id = i.party_id and p.tenant_id = p_tenant
    left join lateral (select sum(x.tds_amount) tds from public.invoice_receipts x where x.invoice_id = i.id and x.voided_at is null and x.tds_amount > 0) r on true
   where exists (select 1 from unnest(array[i.invoice_no, i.erp_ref, i.proforma_no, i.zoho_invoice_number]) n where length(regexp_replace(n, '[^A-Za-z0-9]+', '', 'g')) >= 4 and strpos(public._tds_fold(sg), public._tds_fold(n)) > 0);
  if ids is null then return jsonb_build_object('ok', false, 'kind', 'not-theirs', 'why', 'The invoice number on this declaration is not one of the invoices here.'); end if;
  if p_invoice is not null and not p_invoice = any (ids) then
    return jsonb_build_object('ok', false, 'kind', 'mismatch', 'why', 'This declaration is for ' || nos || ', not for this invoice. Open that invoice and upload it there.'); end if;

  pct := (regexp_match(replace(substring(t from 'DEDUCTED' || g || 'TDS(.*?)AGAINST' || g || 'INVOICE'), ',', '.'), '[0-9]+(?:\.[0-9]+)?'))[1]::numeric;
  r_net := public._tds_amounts(substring(t from 'NET' || g || 'AMOUNT[ :.-]*(.*?)TDS' || g || 'AMOUNT'));
  r_tds := public._tds_amounts(substring(t from 'TDS' || g || 'AMOUNT[ :.-]*(.*?)TOTAL' || g || 'AMOUNT'));
  r_tot := public._tds_amounts(substring(t from 'TOTAL' || g || 'AMOUNT[ :.-]*(.*?)PAID' || g || 'AMOUNT'));
  r_paid := public._tds_amounts(substring(t from 'PAID' || g || 'AMOUNT[ :.-]*(.*?)WE' || g || 'HEREBY'));
  -- a USD invoice may be declared in rupees at our own rate
  if coalesce(cur, 'INR') <> 'INR' and fx > 1 and not public._tds_near(r_tot, tot, 2) and public._tds_near(r_tot, tot * fx, tot * fx * 0.02) then
    net := r_net[1]; if abs(net - tot * fx) > tot * fx * 0.25 then net := null; end if; tds := round(tds * fx, 2); tot := r_tot[1]; cur := 'INR'; end if;
  -- before the payment is entered there is no TDS on our side yet: it is worked out from their own %
  if coalesce(tds, 0) = 0 then tds := round(net * coalesce(pct, 2) / 100, 2); end if;
  if not public._tds_near(r_net, net, 2) then off := off || format('net amount %s, the invoice has %s', coalesce(to_char(r_net[1], say), 'not readable'), coalesce(to_char(net, say), '-')); end if;
  if not public._tds_near(r_tds, tds, greatest(2, tds * 0.002)) then off := off || format('TDS amount %s, we have %s', coalesce(to_char(r_tds[1], say), 'not readable'), to_char(tds, say)); end if;
  if not public._tds_near(r_tot, tot, 2) then off := off || format('total amount %s, the invoice has %s', coalesce(to_char(r_tot[1], say), 'not readable'), to_char(tot, say)); end if;
  if not public._tds_near(r_paid, tot - tds, greatest(3, tds * 0.002)) then off := off || format('paid amount %s, it should be %s', coalesce(to_char(r_paid[1], say), 'not readable'), to_char(tot - tds, say)); end if;
  if pct is null or net > 0 and abs(net * pct / 100 - tds) > greatest(2, tds * 0.01) then off := off || format('TDS %s%%, the amounts work out to %s%%', coalesce(pct::text, '?'), to_char(tds / nullif(net, 0) * 100, 'FM990.0#')); end if;
  if v_dates = 1 and not public._tds_date_on(sg, v_date) then off := off || format('the invoice date is not %s', to_char(v_date, 'DD Mon YYYY')); end if;
  if not exists (select 1 from unnest(v_names) n where length(n) >= 4 and strpos(public._tds_fold(substring(t from 'COMPANY' || g || 'NAME(.*?)COMPANY' || g || 'PAN')), public._tds_fold(n)) > 0) then off := off || 'the company name is not the invoice''s customer'::text; end if;
  if length(v_pan) = 10 and strpos(public._tds_fold(substring(t from 'COMPANY' || g || 'PAN(.*?)COMPANY' || g || 'TAN')), public._tds_fold(v_pan)) = 0 then off := off || 'the PAN is not this customer''s PAN'::text; end if;
  v_read := jsonb_build_object('net', r_net[1], 'tds', r_tds[1], 'total', r_tot[1], 'paid', r_paid[1], 'pct', pct, 'invoices', nos);
  if cardinality(off) > 0 then
    return jsonb_build_object('ok', false, 'kind', 'mismatch', 'read', v_read, 'why', 'It does not match invoice ' || nos || ': ' || array_to_string(off, '; ') || '. Ask the customer to correct it, or if it is right on the paper, upload a clearer PDF.'); end if;
  return jsonb_build_object('ok', true, 'for', to_jsonb(ids), 'read', v_read);
end $f$;
revoke all on function public._tds_letter_against(text, text, uuid, uuid, uuid, uuid, uuid), public._tds_amounts(text), public._tds_near(numeric[], numeric, numeric), public._tds_date_on(text, date) from public, anon, authenticated;

select pg_temp.swap('public.tds_letter_check(text,text,text,text,uuid,uuid,uuid,text,jsonb)', $o$  if v_party is not null and v ->> 'kind' = 'not-theirs' then$o$,
$n$  if (v ->> 'ok')::boolean and v ->> 'kind' in ('declaration', 'certificate') then v := v || public._tds_letter_against(v ->> 'kind', left(p_text, 40000), v_t, p_ff, p_booking, p_invoice, v_party); end if; -- 4056
  if v_party is not null and v ->> 'kind' = 'not-theirs' then$n$);
-- an Admin's yes is for the invoice it was given on, or for the ones on that booking where TDS was cut
select pg_temp.swap('public.tds_letter_check(text,text,text,text,uuid,uuid,uuid,text,jsonb)', $o$v := jsonb_build_object('ok', true, 'kind', 'admin', 'why', v ->> 'why');$o$,
$n$v := jsonb_build_object('ok', true, 'kind', 'admin', 'why', v ->> 'why', 'read', v -> 'read', 'for', (select coalesce(jsonb_agg(i.id), '[]') from public._tds_letter_invoices(v_t, p_ff, p_booking, p_invoice, null) i
      where i.id = p_invoice or p_invoice is null and exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null and r.tds_amount > 0)));$n$);
select pg_temp.swap('public.tds_letter_check(text,text,text,text,uuid,uuid,uuid,text,jsonb)', $o$admin_reason, words, page, checked_by, checked_by_name)$o$, $n$admin_reason, words, page, checked_by, checked_by_name, for_invoices, read)$n$);
select pg_temp.swap('public.tds_letter_check(text,text,text,text,uuid,uuid,uuid,text,jsonb)', $o$, 600), p_page, auth.uid(), v_me);$o$,
$n$, 600), p_page, auth.uid(), v_me, coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(case when (v ->> 'ok')::boolean then v -> 'for' end) x), '{}'), v -> 'read');$n$);

-- ---------- is this invoice's own declaration in: a file that passed for it, and still stands somewhere
create function public._tds_invoice_in(p_inv uuid) returns boolean language sql stable security definer set search_path = '' as $f$
  select exists (select 1 from public.tds_letter_checks c where c.ok and c.for_invoices @> array[p_inv]
    and (exists (select 1 from public.ff_doc_files d where d.tenant_id = c.tenant_id and d.storage_path = c.path and d.slot = 'TDS_LETTER' and d.deleted_at is null)
      or exists (select 1 from public.booking_documents d where d.tenant_id = c.tenant_id and d.storage_path = c.path and d.doc_type = 'TDS_LETTER')
      or exists (select 1 from public.invoices i where i.tenant_id = c.tenant_id and i.tds_letter ->> 'path' = c.path and i.deleted_at is null))) $f$;
-- Tax Invoices of this customer whose declaration is late: TDS cut, made more than 3 days ago (India dates), nothing in. Not the ones of the booking asked for
create function public._tds_late(p_tenant uuid, p_party uuid, p_ff uuid, p_booking uuid)
returns table (id uuid, no text, ff uuid, booking uuid, ref text, party text, made_on date) language sql stable security definer set search_path = '' as $f$
  select i.id, coalesce(i.zoho_invoice_number, i.erp_ref, i.invoice_no), i.ff_shipment_id, i.booking_id, coalesce(f.ref, b.booking_ref), i.party_name, d.made
    from public.invoices i
    cross join lateral (select coalesce((i.tax_invoice_at at time zone 'Asia/Kolkata')::date, i.invoice_date) made) d
    left join public.ff_shipments f on f.id = i.ff_shipment_id left join public.bookings b on b.id = i.booking_id
   where public._tds_scan_on(p_tenant) and i.tenant_id = p_tenant and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void')
     and (i.party_id = p_party or i.party_id in (select q.id from public.parties q join public.parties me on me.id = p_party and me.tenant_id = p_tenant
            where q.tenant_id = p_tenant and length(coalesce(me.pan, substr(me.gstin, 3, 10))) = 10 and upper(coalesce(q.pan, substr(q.gstin, 3, 10))) = upper(coalesce(me.pan, substr(me.gstin, 3, 10)))))
     and (p_ff is null or i.ff_shipment_id is distinct from p_ff) and (p_booking is null or i.booking_id is distinct from p_booking)
     and (now() at time zone 'Asia/Kolkata')::date > d.made + 3
     and exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null and r.tds_amount > 0)
     and not public._tds_invoice_in(i.id)
   order by d.made, 2 $f$;
revoke all on function public._tds_invoice_in(uuid), public._tds_late(uuid, uuid, uuid, uuid) from public, anon, authenticated;

-- the Tax Invoice waits; the proforma does not
select pg_temp.swap('public.create_tax_invoice(uuid)', $o$  select * into cs from public.company_settings where tenant_id = inv.tenant_id;$o$,
$n$  -- 4056: another booking's TDS declaration is more than 3 days late. No Admin way round: the right declaration lets it go
  if inv.type = 'AR' and coalesce(inv.doc_kind, 'Proforma') not in ('Credit Note', 'Debit Note') then
    declare v_late text := (select string_agg(l.no || coalesce(' (' || l.ref || ')', '') || ' of ' || to_char(l.made_on, 'DD Mon'), ', ') from public._tds_late(inv.tenant_id, inv.party_id, inv.ff_shipment_id, inv.booking_id) l);
    begin
      if v_late is not null then
        raise exception 'TDS declaration not received within 3 days of the Tax Invoice: %. The proforma can still be sent. The Tax Invoice can be made once the declaration is uploaded.', v_late using errcode = 'restrict_violation';
      end if;
    end;
  end if;
  select * into cs from public.company_settings where tenant_id = inv.tenant_id;$n$);
select pg_temp.swap('public.rks_tax_invoice_check(uuid)', $o$    'docs', to_jsonb(v_d),$o$,
$n$    'docs', to_jsonb(v_d),
    'tds_late', case when coalesce(i.doc_kind, 'Proforma') = 'Proforma' then (select jsonb_agg(jsonb_build_object('id', l.id, 'no', l.no, 'ref', l.ref, 'ff', l.ff, 'booking', l.booking, 'made_on', l.made_on)) from public._tds_late(i.tenant_id, i.party_id, i.ff_shipment_id, i.booking_id) l) end, -- 4056$n$);
select pg_temp.swap('public.rks_tax_invoice_check(uuid)', $o$i.tds_letter is not null or public._tds_letter_in(i.tenant_id, i.ff_shipment_id, i.booking_id)$o$, $n$public._tds_invoice_in(i.id)$n$);

-- the notes: each invoice for itself
select pg_temp.swap('public._tds_not_received(uuid)', $o$i.deleted_at is null and i.tds_letter is null$o$, $n$i.deleted_at is null and (public._tds_scan_on(i.tenant_id) or i.tds_letter is null)$n$);
select pg_temp.swap('public._tds_not_received(uuid)', $o$and not public._tds_letter_in(i.tenant_id, i.ff_shipment_id, i.booking_id)$o$,
$n$and case when public._tds_scan_on(i.tenant_id) then not public._tds_invoice_in(i.id) else not public._tds_letter_in(i.tenant_id, i.ff_shipment_id, i.booking_id) end$n$);
-- a booking: a file is there, and no invoice on it is still without its own
insert into public._functions_before (migration, signature, body) values (4056, 'public._tds_letter_in(uuid,uuid,uuid)', pg_get_functiondef('public._tds_letter_in(uuid,uuid,uuid)'::regprocedure)) on conflict do nothing;
create or replace function public._tds_letter_in(p_tenant uuid, p_ff uuid, p_booking uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select ((p_ff is not null and exists (select 1 from public.ff_doc_files d where d.tenant_id = p_tenant and d.ff_shipment_id = p_ff and d.slot = 'TDS_LETTER' and d.deleted_at is null))
      or (p_booking is not null and exists (select 1 from public.booking_documents d where d.tenant_id = p_tenant and d.booking_id = p_booking and d.doc_type = 'TDS_LETTER'))
      or (p_booking is not null and exists (select 1 from public.invoices i where i.tenant_id = p_tenant and i.booking_id = p_booking and i.tds_letter is not null and i.deleted_at is null)))
    and (not public._tds_scan_on(p_tenant) or not exists (select 1 from public.invoices n where n.tenant_id = p_tenant and n.type = 'AR' and n.deleted_at is null and coalesce(n.status, '') not in ('Cancelled', 'Void')
          and (n.ff_shipment_id = p_ff or n.booking_id = p_booking) and exists (select 1 from public.invoice_receipts r where r.invoice_id = n.id and r.voided_at is null and r.tds_amount > 0) and not public._tds_invoice_in(n.id))) $f$;
select pg_temp.swap('public.tds_letter_status(uuid,uuid)', $o$'pending', v_cut and v_letter is null$o$, $n$'pending', v_cut and not public._tds_letter_in(v_t, p_ff, p_booking)$n$);
select pg_temp.swap('public.tds_letter_status(uuid,uuid)', $o$'on', r.received_on, 'auto', r.tds_auto$o$, $n$'on', r.received_on, 'auto', r.tds_auto, 'in', public._tds_invoice_in(i.id),
             'due', case when i.doc_kind = 'Tax Invoice' then coalesce((i.tax_invoice_at at time zone 'Asia/Kolkata')::date, i.invoice_date) + 3 end$n$);

insert into public._functions_before (migration, signature, body) values (4056, '(done)', 'select 1');
notify pgrst, 'reload schema';
