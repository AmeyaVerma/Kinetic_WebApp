/* Siddharth, 24 Dec: "suggest auto link transactions as a suggestion for Sudarshan sir in his home page as a card". The matching is the bank feed's own (_bank_suggest), exact amounts only:
   a bank payment and the Zoho bill it paid, with the uploaded line invoice (and so the booking) found by the bill's number; an uploaded invoice and its Zoho bill; money received and the
   invoice it settles; money received that fits nothing. Nothing is linked until someone presses. sure = one payment and one bill of that amount for that vendor. */
create table public.link_suggestion_skips (tenant_id uuid not null references public.tenants(id), key text not null, by_user uuid default auth.uid(), at timestamptz not null default now(), primary key (tenant_id, key));
alter table public.link_suggestion_skips enable row level security;
revoke all on public.link_suggestion_skips from anon, authenticated;

create or replace function public._purchase_bill_no(p_vendor_no text, p_file text, p_no text) returns boolean language sql immutable as $$
  select length(regexp_replace(coalesce(p_no, ''), '[^A-Za-z0-9]', '', 'g')) >= 8
     and strpos(upper(regexp_replace(concat_ws('|', p_vendor_no, p_file), '[^A-Za-z0-9|]', '', 'g')), upper(regexp_replace(p_no, '[^A-Za-z0-9]', '', 'g'))) > 0 $$;

create or replace function public.link_suggestions() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public.bank_match_can() or not public.zoho_books_can_view() then return null; end if;
  return (with s as materialized (select x.*, t.amount tamt, t.date, t.reference, t.description, t.payee from public._bank_suggest(v_t, null, null, 120, 45) x join public.zoho_bank_txns t on t.tenant_id = v_t and t.txn_id = x.txn_id where x.reasons like 'amount equals%'),
  b as (select s.*, z.status, z.doc_date from s join public.zoho_books_docs z on z.tenant_id = v_t and z.kind = 'bill' and z.zoho_id = s.bill_ref where s.kind = 'bill' and s.bill_source = 'zoho' and s.score >= 55),
  g as (select b.*, dense_rank() over (partition by b.party, round(b.open_amount) order by b.tamt desc, b.date, b.txn_id) tr, dense_rank() over (partition by b.party, round(b.open_amount) order by (b.status = 'paid') desc, b.open_amount desc, b.doc_date, b.doc_no) br from b),
  p as (select g.*, (select count(distinct x.txn_id) from b x where x.party = g.party and round(x.open_amount) = round(g.open_amount)) nt, (select count(distinct x.bill_ref) from b x where x.party = g.party and round(x.open_amount) = round(g.open_amount)) nb from g where g.tr = g.br),
  docs as (select d.id, d.ff_shipment_id, d.zoho_bill_id, coalesce(d.vendor_invoice_no, d.file_name) nm, z.zoho_id, z.number, z.party_name, z.total * coalesce(z.exchange_rate, 1) inr, z.status, f.ref
             from public.sales_purchase_docs d join public.zoho_books_docs z on z.tenant_id = v_t and z.kind = 'bill' and z.removed_at is null and z.status not in ('void', 'draft') and (z.zoho_id = d.zoho_bill_id or d.zoho_bill_id is null and public._purchase_bill_no(d.vendor_invoice_no, d.file_name, z.number))
             left join public.ff_shipments f on f.id = d.ff_shipment_id where d.tenant_id = v_t and d.removed_at is null and d.confirmed_at is not null),
  k as (select key from public.link_suggestion_skips where tenant_id = v_t),
  iv as (select distinct on (s.txn_id) s.* from s where s.kind = 'invoice' order by s.txn_id, s.score desc, abs(s.open_amount - s.amount)),
  allr as (
    select 1 o, p.date d, jsonb_build_object('key', p.txn_id || ':' || p.bill_ref, 'kind', 'bill', 'txn', p.txn_id, 'bill', p.bill_ref, 'doc', dc.id, 'no', p.doc_no, 'party', p.party, 'amount', p.amount, 'on', p.date, 'utr', p.reference, 'ff', dc.ff_shipment_id, 'ref', dc.ref,
           'sure', p.nt = 1 and p.nb = 1 and p.score >= 70, 'same', case when p.nt > 1 or p.nb > 1 then greatest(p.nt, p.nb) end) j
      from p left join lateral (select * from docs where docs.zoho_id = p.bill_ref limit 1) dc on true
    union all
    select 2, null, jsonb_build_object('key', 'doc:' || dc.id, 'kind', 'doc', 'bill', dc.zoho_id, 'doc', dc.id, 'no', dc.number, 'party', dc.party_name, 'amount', round(dc.inr, 2), 'ff', dc.ff_shipment_id, 'ref', dc.ref, 'sure', true, 'status', dc.status)
      from docs dc where dc.zoho_bill_id is null and not exists (select 1 from p where p.bill_ref = dc.zoho_id)
    union all
    select 0, iv.date, jsonb_build_object('key', iv.txn_id || ':' || iv.invoice_id, 'kind', 'invoice', 'txn', iv.txn_id, 'invoice', iv.invoice_id, 'no', iv.doc_no, 'party', iv.party, 'amount', iv.amount, 'open', iv.open_amount, 'on', iv.date, 'utr', iv.reference, 'ff', iv.booking_id, 'ref', iv.booking_ref, 'sure', false, 'why', iv.reasons) from iv
    union all
    select 3, t.date, jsonb_build_object('key', 'in:' || t.txn_id, 'kind', 'loose', 'txn', t.txn_id, 'party', coalesce(nullif(t.payee, ''), nullif(split_part(t.description, '-', 3), ''), t.description), 'amount', public._bank_txn_left(v_t, t.txn_id), 'on', t.date, 'utr', t.reference, 'sure', false)
      from public.zoho_bank_txns t where t.tenant_id = v_t and t.removed_at is null and t.direction = 'in' and t.status = 'uncategorized' and t.date >= current_date - 120 and public._bank_txn_left(v_t, t.txn_id) > 1
       and t.description not ilike '%-RKS GLOBAL LOGISTICS%' and not exists (select 1 from iv where iv.txn_id = t.txn_id))
  select coalesce(jsonb_agg(a.j order by a.o, a.d desc nulls last, a.j ->> 'no'), '[]'::jsonb) from allr a where not exists (select 1 from k where k.key = a.j ->> 'key'));
end $$;

/* links what was pressed: the uploaded invoice to its Zoho bill, and the bank payment to that bill. Money received is recorded on the invoice itself, with its advice and TDS. */
create or replace function public.link_suggestion_accept(p_keys text[]) returns int language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); r jsonb; n int := 0; v_doc public.sales_purchase_docs%rowtype; v_amt numeric; v_open numeric; v_all jsonb := public.link_suggestions();
begin
  if v_all is null then raise exception 'You cannot link bank payments.' using errcode = 'insufficient_privilege'; end if;
  for r in select x from jsonb_array_elements(v_all) x where x ->> 'key' = any (p_keys) and x ->> 'kind' in ('bill', 'doc') loop
    v_doc := null;
    if r ->> 'doc' is not null then
      select * into v_doc from public.sales_purchase_docs where id = (r ->> 'doc')::uuid;
      if v_doc.zoho_bill_id is null then perform public.purchase_doc_link(v_doc.id, r ->> 'bill'); end if;
    end if;
    if r ->> 'txn' is not null then
      select round(z.total * coalesce(nullif(z.exchange_rate, 0), 1), 2) - coalesce((select sum(l.amount) from public.bank_txn_links l where l.tenant_id = v_t and l.bill_source = 'zoho' and l.bill_ref = z.zoho_id and l.removed_at is null), 0) into v_open
        from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = 'bill' and z.zoho_id = r ->> 'bill';
      v_amt := round(least(public._bank_txn_left(v_t, r ->> 'txn'), v_open + 1), 2);
      if v_doc.id is not null then perform public.purchase_doc_pay(v_doc.id, r ->> 'txn', v_amt);
      else perform public.bank_link_booking(r ->> 'txn', null, v_amt, 'zoho', r ->> 'bill', 'Suggested by the ERP'); end if;
    end if;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'That suggestion is not there any more. Reload the page.' using errcode = 'no_data_found'; end if;
  return n;
end $$;
create or replace function public.link_suggestion_skip(p_key text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.bank_match_can() then raise exception 'You cannot do this.' using errcode = 'insufficient_privilege'; end if;
  insert into public.link_suggestion_skips (tenant_id, key) values (public.auth_tenant_id(), left(p_key, 200)) on conflict do nothing;
end $$;
revoke all on function public.link_suggestions(), public.link_suggestion_accept(text[]), public.link_suggestion_skip(text), public._purchase_bill_no(text, text, text) from public, anon;
grant execute on function public.link_suggestions(), public.link_suggestion_accept(text[]), public.link_suggestion_skip(text) to authenticated;
