-- 1163 (final decisions, Part D, "More automation"): Zoho match SUGGESTIONS that staff confirm. Nothing is matched or marked on
-- its own. Nothing in this file runs on live until Ameya applies it; the vendor bill part also needs the zoho-invoice edge function
-- redeployed (new read-only action "bills_sync"). Needs 0295 and 0296 applied first.
--
--   1. Zoho vendor bills: zoho_bill_feed keeps the bills read from Zoho (read only). For each, the booking whose line booking number
--      or BL number (MBL or HBL) appears in the Zoho bill number, reference or notes is SUGGESTED. Finance or an Admin confirms the
--      booking (or picks another) or says "Not this one". Confirming only records the link; nothing is written to Zoho.
--   2. Zoho payments: zoho_payment_suggestions_all() lists every waiting "Zoho shows a payment for this invoice" suggestion in one
--      place (Invoicing, Receipts and ageing tab). Confirm and Not this one use the existing confirm_zoho_payment and
--      dismiss_zoho_payment (0295): confirming records the receipt, which marks the invoice paid or part paid.

-- 1. Zoho vendor bills ------------------------------------------------------------------------------------------------------------
create table if not exists public.zoho_bill_feed (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  zoho_bill_id text not null,
  bill_number text, reference_number text, notes text,
  vendor_name text, zoho_contact_id text,
  bill_date date, total numeric, currency text, zoho_status text,
  suggested_ff_id uuid, suggested_on text,           -- 'line booking no.' or 'BL'
  status text not null default 'Waiting' check (status in ('Waiting','Confirmed','Dismissed','No match')),
  ff_shipment_id uuid,                                -- set only when a person confirms
  decided_by text, decided_at timestamptz,
  fetched_at timestamptz not null default now(),
  unique (tenant_id, zoho_bill_id)
);
alter table public.zoho_bill_feed enable row level security;
drop policy if exists read_zoho_bill_feed on public.zoho_bill_feed;
create policy read_zoho_bill_feed on public.zoho_bill_feed for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance'))));

-- the booking a piece of Zoho text points to: line booking number first, then the MBL or HBL number (5 characters or more)
create or replace function public._zoho_bill_guess(p_tenant uuid, p_text text) returns table (ff_id uuid, matched_on text)
language sql stable security definer set search_path to 'public' as $$
  select s.id, case when s.line_booking_no is not null and length(trim(s.line_booking_no)) >= 5 and position(lower(trim(s.line_booking_no)) in lower(p_text)) > 0 then 'line booking no.' else 'BL' end
    from public.ff_shipments s
   where s.tenant_id = p_tenant and s.deleted_at is null and not coalesce(s.is_test, false) and coalesce(p_text, '') <> ''
     and ((s.line_booking_no is not null and length(trim(s.line_booking_no)) >= 5 and position(lower(trim(s.line_booking_no)) in lower(p_text)) > 0)
       or (s.mbl_no is not null and length(trim(s.mbl_no)) >= 5 and position(lower(trim(s.mbl_no)) in lower(p_text)) > 0)
       or (s.hbl_no is not null and length(trim(s.hbl_no)) >= 5 and position(lower(trim(s.hbl_no)) in lower(p_text)) > 0))
   order by 2 desc, s.created_at desc
   limit 1
$$;
revoke all on function public._zoho_bill_guess(uuid, text) from public, anon, authenticated;

-- called by the edge function only (service role): store what Zoho shows and work out a suggestion for each new or waiting bill
create or replace function public.zoho_ingest_bill_feed(p_tenant uuid, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare r jsonb; n int := 0; n_sug int := 0; f public.zoho_bill_feed%rowtype; g record;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    insert into public.zoho_bill_feed (tenant_id, zoho_bill_id, bill_number, reference_number, notes, vendor_name, zoho_contact_id, bill_date, total, currency, zoho_status, fetched_at)
    values (p_tenant, r ->> 'bill_id', r ->> 'bill_number', r ->> 'reference_number', r ->> 'notes', r ->> 'vendor_name', r ->> 'vendor_id',
            nullif(r ->> 'date', '')::date, nullif(r ->> 'total', '')::numeric, r ->> 'currency', r ->> 'status', now())
    on conflict (tenant_id, zoho_bill_id) do update set bill_number = excluded.bill_number, reference_number = excluded.reference_number, notes = excluded.notes,
      vendor_name = excluded.vendor_name, zoho_contact_id = excluded.zoho_contact_id, bill_date = excluded.bill_date, total = excluded.total,
      currency = excluded.currency, zoho_status = excluded.zoho_status, fetched_at = now();
    n := n + 1;
  end loop;
  -- bills the ERP itself saved in Zoho are already linked to their booking (zoho_bills), so they are not suggested again
  update public.zoho_bill_feed z set status = 'Confirmed', ff_shipment_id = vb.ff_shipment_id, decided_by = 'Saved from the ERP', decided_at = now()
    from public.zoho_bills zb join public.vendor_bills vb on vb.id = zb.bill_id
   where z.tenant_id = p_tenant and z.status in ('Waiting', 'No match') and zb.zoho_bill_id = z.zoho_bill_id;
  for f in select * from public.zoho_bill_feed where tenant_id = p_tenant and status in ('Waiting', 'No match') loop
    select * into g from public._zoho_bill_guess(p_tenant, concat_ws(' ', f.bill_number, f.reference_number, f.notes));
    if g.ff_id is not null then
      update public.zoho_bill_feed set suggested_ff_id = g.ff_id, suggested_on = g.matched_on, status = 'Waiting' where id = f.id;
      n_sug := n_sug + 1;
    else
      update public.zoho_bill_feed set suggested_ff_id = null, suggested_on = null, status = 'No match' where id = f.id;
    end if;
  end loop;
  return jsonb_build_object('bills', n, 'suggestions', n_sug);
end $function$;
revoke all on function public.zoho_ingest_bill_feed(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.zoho_ingest_bill_feed(uuid, jsonb) to service_role;

-- the screen: bills still waiting for a person, with the suggested booking
create or replace function public.zoho_bill_feed_queue() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'bill_number', z.bill_number, 'reference', z.reference_number, 'vendor', z.vendor_name, 'date', z.bill_date,
      'total', z.total, 'currency', z.currency, 'zoho_status', z.zoho_status, 'status', z.status, 'suggested_on', z.suggested_on,
      'ff_id', s.id, 'ff_ref', s.ref, 'line_booking_no', s.line_booking_no, 'customer', s.customer_name) order by z.bill_date desc nulls last)
    from public.zoho_bill_feed z left join public.ff_shipments s on s.id = z.suggested_ff_id
   where z.tenant_id = public.auth_tenant_id() and z.status in ('Waiting', 'No match')), '[]'::jsonb);
end $function$;
revoke all on function public.zoho_bill_feed_queue() from public, anon;
grant execute on function public.zoho_bill_feed_queue() to authenticated;

-- a person confirms the booking (the suggested one, or another they pick by its booking number), or says "Not this one"
create or replace function public.decide_zoho_bill_booking(p_id uuid, p_confirm boolean, p_ff uuid default null) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare z public.zoho_bill_feed%rowtype; v_me text; v_ff uuid;
begin
  if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Only Finance or an Admin can match a Zoho bill.' using errcode = 'insufficient_privilege'; end if;
  select * into z from public.zoho_bill_feed where id = p_id and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That Zoho bill is not in the list.' using errcode = 'no_data_found'; end if;
  if z.status not in ('Waiting', 'No match') then raise exception 'That Zoho bill was already decided.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if not p_confirm then
    update public.zoho_bill_feed set status = 'Dismissed', decided_by = coalesce(v_me, 'user'), decided_at = now() where id = z.id;
    return;
  end if;
  v_ff := coalesce(p_ff, z.suggested_ff_id);
  if v_ff is null or not exists (select 1 from public.ff_shipments where id = v_ff and tenant_id = z.tenant_id and deleted_at is null) then
    raise exception 'Pick the booking first.' using errcode = 'restrict_violation';
  end if;
  update public.zoho_bill_feed set status = 'Confirmed', ff_shipment_id = v_ff, decided_by = coalesce(v_me, 'user'), decided_at = now() where id = z.id;
  perform public.audit_event('ZOHO_BILL_MATCHED', 'ff_shipments', v_ff, jsonb_build_object('zoho_bill_id', z.zoho_bill_id, 'bill_number', z.bill_number, 'suggested', v_ff = z.suggested_ff_id));
end $function$;
revoke all on function public.decide_zoho_bill_booking(uuid, boolean, uuid) from public, anon;
grant execute on function public.decide_zoho_bill_booking(uuid, boolean, uuid) to authenticated;

-- 2. Zoho payments: every waiting suggestion in one list ---------------------------------------------------------------------------
create or replace function public.zoho_payment_suggestions_all() returns table (id uuid, invoice_id uuid, invoice_no text, party_name text, ff_shipment_id uuid, amount numeric, paid_on date, reference text, balance numeric)
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then return; end if;
  return query
    select s.id, s.invoice_id, i.invoice_no, i.party_name, i.ff_shipment_id, s.amount, s.paid_on, s.reference, public._invoice_balance(i.id)
      from public.zoho_payment_suggestions s join public.invoices i on i.id = s.invoice_id
     where s.tenant_id = public.auth_tenant_id() and s.status = 'Pending'
     order by s.paid_on nulls last, i.invoice_no;
end $function$;
revoke all on function public.zoho_payment_suggestions_all() from public, anon;
grant execute on function public.zoho_payment_suggestions_all() to authenticated;
