-- 4060 · Finance card "Not closed in Zoho" and its list, all three companies (Siddharth, 30 Dec): "there are a lot of things not closed in zoho yet, we need a
-- list of all that in the finance section make a card which opens a list".
-- Read: what Zoho Books still has open (invoices, bills, drafts), what is issued here and not in Zoho, bookings with no purchase bill there, bank lines not matched.
-- Each part needs the right of its own Finance page. Where Zoho is not connected nothing can be read from it, so a person ticks "entered in Zoho" by hand.
-- Undo: 4060_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4060 and signature = '(done)') then raise exception '4060 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s';

create table public.zoho_entered_marks (
  tenant_id uuid not null references public.tenants(id), part text not null check (part in ('inv_missing', 'bill_missing')), doc_id text not null,
  zoho_no text, marked_by uuid not null, marked_by_name text not null default '', marked_at timestamptz not null default now(),
  primary key (tenant_id, part, doc_id));
alter table public.zoho_entered_marks enable row level security;
revoke all on public.zoho_entered_marks from public, anon, authenticated;
comment on table public.zoho_entered_marks is '4060: documents a person says are entered in Zoho by hand, used while Zoho is not connected. Read and written by functions only.';

/** May this person see (p_use false) or tick off (p_use true) this part of the list? */
create function public._zoho_part_right(p_part text, p_use boolean) returns boolean language plpgsql stable security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); v_w text := case when p_use then '.use' else '.view' end; k text;
begin
  if auth.uid() is null or v_t is null then return false; end if;
  if public.is_fedrex_tenant(v_t) then
    k := case when p_part in ('inv_open', 'inv_missing') then 'cfs.invoices' when p_part in ('bill_open', 'bill_missing') then 'cfs.bills' when p_part = 'bank' then 'cfs.bank' end;
    return k is not null and (public.is_company_admin(v_t) or public.cfs_can(k || v_w));
  end if;
  if not public._rks_pay_rules(v_t) then return false; end if;
  k := case p_part when 'inv_open' then 'fin.receivables' when 'bill_open' then 'fin.payables' when 'inv_missing' then 'fin.sales_register' when 'bill_missing' then 'fin.purchases' when 'bank' then 'fin.bank' end;
  if k is null then return false; end if;
  begin perform public.fin_gate(array[k || v_w]); return true; exception when insufficient_privilege then return false; end;
end $f$;

create function public.zoho_not_closed()
 returns table(part text, doc_id text, number text, doc_kind text, party text, doc_date date, due_date date, days_open integer, currency text, total numeric, open_amount numeric, open_inr numeric, ref text, freight boolean, note text, can_mark boolean)
 language plpgsql stable security definer set search_path to 'public' as $f$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date; v_on boolean; v_inv boolean; v_bill boolean;
begin
  if v_t is null or not (public.is_fedrex_tenant(v_t) or public._rks_pay_rules(v_t)) then raise exception 'You do not have access to this list.' using errcode = 'insufficient_privilege'; end if;
  v_on := exists (select 1 from public.zoho_connections z where z.tenant_id = v_t and z.connected);
  v_inv := public._zoho_part_right('inv_open', false); v_bill := public._zoho_part_right('bill_open', false);
  if not (v_inv or v_bill or public._zoho_part_right('inv_missing', false) or public._zoho_part_right('bill_missing', false) or public._zoho_part_right('bank', false)) then
    raise exception 'You do not have access to this list.' using errcode = 'insufficient_privilege';
  end if;

  -- what Zoho Books itself still has open, or only as a draft
  return query
  select (case when d.kind = 'bill' then 'bill_open' else 'inv_open' end)::text, d.zoho_id::text, coalesce(d.number, '')::text,
         (case when d.kind = 'bill' then 'Bill' else 'Invoice' end || case when d.status = 'draft' then ', draft' else '' end)::text, coalesce(d.party_name, '')::text, d.doc_date, d.due_date,
         greatest(v_today - coalesce(d.due_date, d.doc_date), 0)::int, coalesce(nullif(d.currency, ''), 'INR')::text, d.total,
         (case when d.status = 'draft' then d.total else d.balance end), round((case when d.status = 'draft' then d.total else d.balance end) * coalesce(nullif(d.exchange_rate, 0), 1), 2),
         coalesce(s.ref, i.ref)::text, (s.ref is not null or i.freight),
         (case when d.status = 'draft' then 'Only a draft in Zoho: approve it there or delete it'
               when d.kind = 'bill' then case when s.ref is null then 'Not paid in Zoho, and not linked to a booking' else 'Not paid in Zoho' end
               when i.paid then 'Paid here' || coalesce(' on ' || to_char(i.on_, 'DD/MM/YYYY'), '') || coalesce(', UTR ' || i.refs, '') || ': enter the payment in Zoho'
               when i.id is null then 'Only in Zoho: not connected to an invoice here'
               when d.balance < d.total then 'Part paid: the rest is still to come' else 'Customer has not paid' end)::text, false
    from public.zoho_books_docs d
    left join public.ff_shipments s on d.kind = 'bill' and s.id = d.ff_shipment_id and s.tenant_id = v_t
    left join lateral (
      select v.id, coalesce(fs.ref, bk.booking_ref) as ref, fs.id is not null as freight, r.on_, r.refs,
             (v.status = 'Paid' or (r.on_ is not null and public._invoice_balance(v.id) <= 0.005)) as paid
        from public.invoices v left join public.ff_shipments fs on fs.id = v.ff_shipment_id left join public.bookings bk on bk.id = v.booking_id
        left join lateral (select max(x.received_on) on_, string_agg(distinct nullif(trim(x.reference), ''), ', ') filter (where x.reference ~ '[0-9]{4}') refs from public.invoice_receipts x where x.invoice_id = v.id and x.voided_at is null) r on true
       where d.kind = 'invoice' and v.tenant_id = v_t and v.type = 'AR' and v.deleted_at is null
         and (v.zoho_invoice_id = d.zoho_id or (v.zoho_invoice_id is null and nullif(trim(d.number), '') is not null and upper(trim(d.number)) = upper(trim(v.erp_ref))))
       order by (v.zoho_invoice_id = d.zoho_id) desc nulls last limit 1) i on true
   where d.tenant_id = v_t and d.removed_at is null and d.kind in ('invoice', 'bill') and d.status not in ('void', 'paid') and (d.balance >= 1 or d.status = 'draft')
     and ((d.kind = 'invoice' and v_inv) or (d.kind = 'bill' and v_bill))
     -- a draft of an invoice made here stands under "not in Zoho"
     and not (d.kind = 'invoice' and d.status = 'draft' and i.id is not null);

  if public.is_fedrex_tenant(v_t) then
    if public._zoho_part_right('inv_missing', false) then return query
      select 'inv_missing'::text, x.id::text, x.invoice_no::text, 'Tax Invoice'::text, coalesce(x.customer_name, '')::text, x.invoice_date, null::date, greatest(v_today - x.invoice_date, 0)::int, 'INR'::text,
             x.total, x.total, x.total, x.id::text, false, 'Issued here, not in Zoho'::text, not v_on and public._zoho_part_right('inv_missing', true)
        from public.cfs_invoices x where x.tenant_id = v_t and x.status = 'issued' and x.deleted_at is null and nullif(trim(x.zoho_ref), '') is null;
      return query
      select 'inv_missing'::text, n.id::text, n.note_no::text, (case n.kind when 'credit' then 'Credit Note' else 'Debit Note' end)::text, coalesce(n.party_name, '')::text, n.note_date, null::date, greatest(v_today - n.note_date, 0)::int, 'INR'::text,
             (case n.kind when 'credit' then -1 else 1 end) * n.total, (case n.kind when 'credit' then -1 else 1 end) * n.total, (case n.kind when 'credit' then -1 else 1 end) * n.total, null::text, false,
             'Approved here, not in Zoho'::text, not v_on and public._zoho_part_right('inv_missing', true)
        from public.cfs_notes n where n.tenant_id = v_t and n.status = 'approved' and n.invoice_id is not null
         and not exists (select 1 from public.zoho_entered_marks m where m.tenant_id = v_t and m.part = 'inv_missing' and m.doc_id = n.id::text);
    end if;
    if public._zoho_part_right('bill_missing', false) then return query
      select 'bill_missing'::text, b.id::text, coalesce(b.bill_no, '')::text, 'Bill'::text, coalesce(b.vendor_name, '')::text, b.bill_date, b.due_date, greatest(v_today - b.bill_date, 0)::int, 'INR'::text,
             b.total, b.total, b.total, null::text, false, 'Approved here, not in Zoho'::text, not v_on and public._zoho_part_right('bill_missing', true)
        from public.cfs_bills b where b.tenant_id = v_t and b.status = 'approved' and nullif(trim(b.zoho_ref), '') is null;
    end if;
    if public._zoho_part_right('bank', false) then return query
      select 'bank'::text, x.id::text, coalesce(nullif(x.narration, ''), 'Bank line')::text, (case when x.credit > 0 then 'Money in' else 'Money out' end)::text, ''::text, x.txn_date, null::date, greatest(v_today - x.txn_date, 0)::int, 'INR'::text,
             greatest(x.credit, x.debit), greatest(x.credit, x.debit), greatest(x.credit, x.debit), null::text, false, 'Bank line not matched yet'::text, false
        from public.cfs_bank_txns x where x.tenant_id = v_t and coalesce(x.match_status, 'none') in ('none', 'suggested');
    end if;
    return;
  end if;

  if public._zoho_part_right('inv_missing', false) or public._zoho_part_right('bill_missing', false) then return query
    select (case l.side when 'invoice' then 'inv_missing' else 'bill_missing' end)::text, l.doc_id, l.number, l.doc_kind, l.party, l.doc_date, l.deadline, greatest(v_today - l.doc_date, 0)::int, coalesce(l.currency, 'INR')::text,
           l.total, l.total, l.total_inr, coalesce(l.booking_ref, b.booking_ref)::text, l.ff_shipment_id is not null, (case when l.side = 'invoice' and not v_on then 'Issued here. ' || 'Zoho is not connected' else l.note end)::text,
           not v_on and public._zoho_part_right(case l.side when 'invoice' then 'inv_missing' else 'bill_missing' end, true)
      from public.fin_zoho_late() l
      left join public.invoices v on l.side = 'invoice' and v.id::text = l.doc_id left join public.bookings b on b.id = v.booking_id
     where not exists (select 1 from public.zoho_entered_marks m where not v_on and m.tenant_id = v_t and m.part = (case l.side when 'invoice' then 'inv_missing' else 'bill_missing' end) and m.doc_id = l.doc_id);
  end if;
  if public._zoho_part_right('bank', false) then return query
    select 'bank'::text, x.txn_id::text, coalesce(nullif(x.payee, ''), nullif(x.description, ''), nullif(x.reference, ''), 'Bank line')::text, (case x.direction when 'in' then 'Money in' else 'Money out' end)::text,
           coalesce(nullif(x.reference, ''), '')::text, x.date, null::date, greatest(v_today - x.date, 0)::int, coalesce(nullif(x.currency, ''), 'INR')::text, x.amount, x.amount, x.amount, null::text, false,
           (case x.direction when 'in' then 'Money in not matched: pick the customer payment in Zoho' else 'Money out not matched: pick the bill or expense in Zoho' end)::text, false
      from public.zoho_bank_txns x where x.tenant_id = v_t and x.removed_at is null and x.status = 'uncategorized';
  end if;
end $f$;

/** "Entered in Zoho", ticked by hand while Zoho is not connected. */
create function public.zoho_mark_entered(p_part text, p_doc text, p_zoho_no text) returns void language plpgsql security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); v_no text := left(nullif(trim(p_zoho_no), ''), 60); v_name text;
begin
  if p_part is null or p_part not in ('inv_missing', 'bill_missing') or not public._zoho_part_right(p_part, true) then raise exception 'You may not mark this as entered in Zoho.' using errcode = 'insufficient_privilege'; end if;
  if exists (select 1 from public.zoho_connections z where z.tenant_id = v_t and z.connected) then raise exception 'Zoho is connected, so the list follows Zoho by itself.'; end if;
  if v_no is null then raise exception 'Type the number it has in Zoho.'; end if;
  if not exists (select 1 from public.zoho_not_closed() z where z.part = p_part and z.doc_id = p_doc and z.can_mark) then raise exception 'This one is not on the list any more.'; end if;
  select coalesce(p.name, '') into v_name from public.profiles p where p.id = auth.uid();
  insert into public.zoho_entered_marks (tenant_id, part, doc_id, zoho_no, marked_by, marked_by_name) values (v_t, p_part, p_doc, v_no, auth.uid(), coalesce(v_name, '')) on conflict do nothing;
  if public.is_fedrex_tenant(v_t) then -- its own cards read this field
    if p_part = 'inv_missing' then update public.cfs_invoices set zoho_ref = v_no where tenant_id = v_t and id::text = p_doc; else update public.cfs_bills set zoho_ref = v_no where tenant_id = v_t and id::text = p_doc; end if;
  end if;
end $f$;

revoke all on function public._zoho_part_right(text, boolean), public.zoho_not_closed(), public.zoho_mark_entered(text, text, text) from public, anon;
revoke all on function public._zoho_part_right(text, boolean) from authenticated;
grant execute on function public.zoho_not_closed(), public.zoho_mark_entered(text, text, text) to authenticated;
insert into public._functions_before (migration, signature, body) values (4060, '(done)', 'select 1');
notify pgrst, 'reload schema';
