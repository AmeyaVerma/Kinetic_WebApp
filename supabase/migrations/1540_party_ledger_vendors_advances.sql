-- 1540 (Siddharth, 19 Dec, change 4 "okay fix"): the party ledger misses three things. Fix them; nothing is rebuilt.
--   1. Vendor bills belong to the party whoever the vendor is. Before, a bill reached a party's ledger only when its agent was
--      linked to the party (agents.party_id). Now each bill finds its party in this order:
--        a. its agent's linked party (as before; a merged party follows merged_into),
--        b. its vendor line's vendor_id when that is a party id,
--        c. the GSTIN of its agent (gst_no / tax_id) matching exactly one party's GSTIN,
--        d. the vendor's name (typed name, vendor line name or agent name) matching exactly one party's legal name, display name
--           or alias, ignoring case, punctuation and "Pvt Ltd / Limited / LLP / M/s".
--      So a line, CFS, transporter or a typed name all land on the right party. The ledger line says how it was matched.
--      A bill's TDS is now its own line, so a vendor that was paid in full shows a zero balance.
--   2. Advances: money received from a party, or paid to a party, before there is an invoice or bill. New table party_advances,
--      written only through party_advance_add / party_advance_void / party_advance_apply. Each advance is its own ledger line.
--      "Apply" settles an invoice (or a purchase bill) from the advance through the normal receipt / payment rules, and the
--      ledger then leaves that receipt or payment out (the money is already in the advance line), so nothing counts twice.
--      What is left unapplied shows on the advance line.
--   3. For the side-by-side Zoho view: each ERP line also carries its Zoho number (invoices), the vendor's own bill number
--      and the Zoho payment id where the Zoho payment match was accepted, so the screen can pair ERP and Zoho lines.
-- Who: reading is unchanged (Admin, or the Customer statement tick). Recording an advance received needs the receipts tick,
-- an advance paid the payables pay tick (same as recording a receipt / a bill payment today). No profit, margin or buy figure.
-- Every company: everything is scoped by tenant. No begin/commit inside, so the rolled-back proof can wrap it. Undo: 1540_undo.sql.

-- one name key for matching names
create or replace function public.party_name_key(p text) returns text
language sql immutable set search_path to 'public' as $$
  select nullif(trim(regexp_replace(
           regexp_replace(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', ' ', 'g'),
             '\m(m s|pvt|private|ltd|limited|llp|llc|inc|co|company|corp|corporation|the)\M', ' ', 'g'),
           '\s+', ' ', 'g')), '')
$$;

-- 1. each vendor bill of a company, with the party it belongs to and how that was found
create or replace function public.vendor_bill_parties(p_tenant uuid)
returns table (bill_id uuid, party_id uuid, matched_by text)
language sql stable security definer set search_path to 'public' as $$
  with keys as (
    select p.id, public.party_name_key(x) as k
      from public.parties p
      cross join lateral unnest(array[p.legal_name, p.display_name] || coalesce(p.aliases, '{}'::text[])) x
     where p.tenant_id = p_tenant and p.merged_into is null
  ),
  by_name as (select k, (array_agg(distinct id))[1] as id from keys where k is not null group by k having count(distinct id) = 1),
  by_gst as (
    select upper(trim(gstin)) as g, (array_agg(id))[1] as id from public.parties
     where tenant_id = p_tenant and merged_into is null and nullif(trim(gstin), '') is not null
     group by 1 having count(*) = 1
  ),
  b as (
    select b.id, a.party_id as agent_party, l.vendor_id as line_vendor,
           upper(trim(coalesce(nullif(trim(a.gst_no), ''), nullif(trim(a.tax_id), '')))) as agent_gst,
           public.party_name_key(b.vendor_name) as k1, public.party_name_key(l.vendor_name) as k2,
           public.party_name_key(a.name) as k3, public.party_name_key(a.legal_name) as k4
      from public.vendor_bills b
      left join public.agents a on a.id = b.vendor_agent_id
      left join public.ff_vendor_lines l on l.id = b.vendor_line_id
     where b.tenant_id = p_tenant
  )
  select x.id, x.pid, x.how from (
    select b.id,
      case when ap.id is not null then coalesce(ap.merged_into, ap.id)
           when lp.id is not null then coalesce(lp.merged_into, lp.id)
           when g.id is not null then g.id
           else coalesce(n1.id, n2.id, n3.id, n4.id) end as pid,
      case when ap.id is not null then 'Agent linked to this party'
           when lp.id is not null then 'Vendor line'
           when g.id is not null then 'GSTIN'
           when coalesce(n1.id, n2.id, n3.id, n4.id) is not null then 'Name' end as how
      from b
      left join public.parties ap on ap.id = b.agent_party and ap.tenant_id = p_tenant
      left join public.parties lp on b.line_vendor ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                and lp.id = b.line_vendor::uuid and lp.tenant_id = p_tenant
      left join by_gst g on g.g = b.agent_gst
      left join by_name n1 on n1.k = b.k1
      left join by_name n2 on n2.k = b.k2
      left join by_name n3 on n3.k = b.k3
      left join by_name n4 on n4.k = b.k4
  ) x where x.pid is not null
$$;
revoke all on function public.vendor_bill_parties(uuid) from public, anon, authenticated;

-- 2. advances
create table if not exists public.party_advances (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  party_id uuid not null references public.parties(id),
  direction text not null check (direction in ('Received', 'Paid')),
  paid_on date not null,
  currency text not null default 'INR',
  amount numeric(14,2) not null check (amount > 0),
  fx_rate numeric(14,6) not null default 1 check (fx_rate > 0),
  amount_inr numeric(14,2) not null check (amount_inr > 0),
  mode text not null default 'Bank transfer',
  reference text,
  note text,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by_name text,
  void_reason text
);
create index if not exists party_advances_party on public.party_advances (tenant_id, party_id);
comment on table public.party_advances is 'Money received from / paid to a party with no invoice or bill yet. Written only by party_advance_* functions. 1540.';

-- what an advance has settled: one row per receipt (invoice) or payment (purchase bill) made from it
create table if not exists public.party_advance_uses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  advance_id uuid not null references public.party_advances(id),
  receipt_id uuid references public.invoice_receipts(id),
  payment_id uuid references public.purchase_payments(id),
  amount_inr numeric(14,2) not null check (amount_inr > 0),
  created_by_name text,
  created_at timestamptz not null default now(),
  check ((receipt_id is null) <> (payment_id is null))
);
create index if not exists party_advance_uses_adv on public.party_advance_uses (advance_id);
create unique index if not exists party_advance_uses_receipt on public.party_advance_uses (receipt_id) where receipt_id is not null;
create unique index if not exists party_advance_uses_payment on public.party_advance_uses (payment_id) where payment_id is not null;

alter table public.party_advances enable row level security;
alter table public.party_advance_uses enable row level security;
drop policy if exists party_advances_read on public.party_advances;
create policy party_advances_read on public.party_advances for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and ((select public.is_admin()) or (select public.can('cust.statement.view'))));
drop policy if exists party_advance_uses_read on public.party_advance_uses;
create policy party_advance_uses_read on public.party_advance_uses for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and ((select public.is_admin()) or (select public.can('cust.statement.view'))));
revoke insert, update, delete on public.party_advances, public.party_advance_uses from anon, authenticated;
grant select on public.party_advances, public.party_advance_uses to authenticated;

drop trigger if exists party_advances_audit on public.party_advances;
create trigger party_advances_audit after insert or update or delete on public.party_advances for each row execute function public.audit_row_change();

-- unapplied INR of an advance (uses on voided receipts do not count)
create or replace function public._advance_unapplied(p_adv uuid) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select a.amount_inr - coalesce((
    select sum(u.amount_inr) from public.party_advance_uses u
      left join public.invoice_receipts r on r.id = u.receipt_id
     where u.advance_id = a.id and (u.receipt_id is null or r.voided_at is null)), 0)
    from public.party_advances a where a.id = p_adv
$$;
revoke all on function public._advance_unapplied(uuid) from public, anon, authenticated;

create or replace function public._advance_gate(p_direction text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select case when p_direction = 'Received' then public.acc_gate('acc.receipts.use', public.can_write_accounts())
              else public.acc_gate('acc.payables.pay.use', false) end
$$;
revoke all on function public._advance_gate(text) from public, anon, authenticated;

create or replace function public.party_advance_add(p_party uuid, p_direction text, p_on date, p_currency text, p_amount numeric,
  p_fx numeric, p_mode text, p_reference text, p_note text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_cur text := upper(coalesce(nullif(trim(p_currency), ''), 'INR')); v_fx numeric; v_id uuid; v_me text;
begin
  if v_t is null then raise exception 'Not signed in.'; end if;
  if coalesce(p_direction, '') not in ('Received', 'Paid') then raise exception 'Choose received or paid.' using errcode = 'restrict_violation'; end if;
  if not public._advance_gate(p_direction) then
    raise exception '%', case when p_direction = 'Received' then 'Only someone who records receipts can record an advance received.'
                              else 'Only someone who pays bills can record an advance paid.' end using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.parties where id = p_party and tenant_id = v_t) then raise exception 'Party not found.' using errcode = 'no_data_found'; end if;
  if p_on is null or p_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'Enter the date (not in the future).' using errcode = 'restrict_violation'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount.' using errcode = 'restrict_violation'; end if;
  v_fx := case when v_cur = 'INR' then 1 else p_fx end;
  if coalesce(v_fx, 0) <= 0 then raise exception 'Enter the exchange rate to INR.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_mode, '') not in ('Bank transfer', 'Cheque', 'Cash', 'UPI', 'Other') then raise exception 'Choose how it was paid.' using errcode = 'restrict_violation'; end if;
  if p_mode <> 'Cash' and coalesce(trim(p_reference), '') = '' then raise exception 'Enter the payment reference (UTR or cheque number).' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.party_advances (tenant_id, party_id, direction, paid_on, currency, amount, fx_rate, amount_inr, mode, reference, note, created_by_name)
  values (v_t, p_party, p_direction, p_on, v_cur, round(p_amount, 2), v_fx, round(p_amount * v_fx, 2), p_mode, nullif(trim(p_reference), ''), nullif(trim(p_note), ''), coalesce(v_me, 'Finance'))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.party_advance_void(p_advance uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.party_advances%rowtype; v_me text;
begin
  select * into a from public.party_advances where id = p_advance and tenant_id = public.auth_tenant_id() for update;
  if not found or a.voided_at is not null then raise exception 'That advance does not exist.' using errcode = 'no_data_found'; end if;
  if not public._advance_gate(a.direction) then raise exception 'You cannot void this advance.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason.' using errcode = 'restrict_violation'; end if;
  if public._advance_unapplied(a.id) < a.amount_inr - 0.005 then raise exception 'Part of this advance is already applied. Void that receipt or payment first.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.party_advances set voided_at = now(), voided_by_name = coalesce(v_me, 'Finance'), void_reason = trim(p_reason) where id = a.id;
end $$;

-- Apply: p_amount is in the invoice's own currency (received) or INR (paid, as bill payments are)
create or replace function public.party_advance_apply(p_advance uuid, p_target uuid, p_amount numeric) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.party_advances%rowtype; i public.invoices%rowtype; b public.vendor_bills%rowtype; v_inr numeric; v_ratio numeric;
        v_res jsonb; v_pay uuid; v_me text; v_on date; v_ref text := 'Advance';
begin
  select * into a from public.party_advances where id = p_advance and tenant_id = public.auth_tenant_id() for update;
  if not found or a.voided_at is not null then raise exception 'That advance does not exist.' using errcode = 'no_data_found'; end if;
  if not public._advance_gate(a.direction) then raise exception 'You cannot apply this advance.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount to apply.' using errcode = 'restrict_violation'; end if;
  v_ref := 'Advance ' || coalesce(a.reference, to_char(a.paid_on, 'DD Mon YYYY'));
  select name into v_me from public.profiles where id = auth.uid();
  if a.direction = 'Received' then
    select * into i from public.invoices where id = p_target and tenant_id = a.tenant_id;
    if not found or i.party_id is distinct from a.party_id then raise exception 'Pick an invoice of this party.' using errcode = 'restrict_violation'; end if;
    v_ratio := case when coalesce(i.grand_total, 0) = 0 then 1
                    else coalesce(i.total_inr, i.grand_total * case when coalesce(i.currency, 'INR') = 'INR' then 1 else coalesce(nullif(i.fx_rate, 0), 1) end) / i.grand_total end;
    v_inr := round(p_amount * v_ratio, 2);
    if v_inr > public._advance_unapplied(a.id) + 0.5 then raise exception 'That is more than what is left of the advance (INR %).', round(public._advance_unapplied(a.id), 2) using errcode = 'restrict_violation'; end if;
    v_on := least(greatest(a.paid_on, i.invoice_date), (now() at time zone 'Asia/Kolkata')::date);
    -- the usual receipt rules (balance due, invoice kind, status) apply
    v_res := public.record_receipt(i.id, v_on, p_amount, 'Other', v_ref, 0, null, null, null, 'From the advance of ' || to_char(a.paid_on, 'DD Mon YYYY'));
    insert into public.party_advance_uses (tenant_id, advance_id, receipt_id, amount_inr, created_by_name)
    values (a.tenant_id, a.id, (v_res->>'receipt')::uuid, least(v_inr, public._advance_unapplied(a.id)), coalesce(v_me, 'Finance'));
  else
    select * into b from public.vendor_bills where id = p_target and tenant_id = a.tenant_id;
    if not found or not exists (select 1 from public.vendor_bill_parties(a.tenant_id) x where x.bill_id = b.id and x.party_id = a.party_id) then
      raise exception 'Pick a bill of this party.' using errcode = 'restrict_violation';
    end if;
    v_inr := round(p_amount, 2);
    if v_inr > public._advance_unapplied(a.id) + 0.005 then raise exception 'That is more than what is left of the advance (INR %).', round(public._advance_unapplied(a.id), 2) using errcode = 'restrict_violation'; end if;
    perform public.record_purchase_payment(b.id, v_inr, v_ref, least(greatest(a.paid_on, coalesce(b.bill_date, a.paid_on)), (now() at time zone 'Asia/Kolkata')::date));
    select id into v_pay from public.purchase_payments where bill_id = b.id and not exists (select 1 from public.party_advance_uses u where u.payment_id = purchase_payments.id)
     order by created_at desc limit 1;
    insert into public.party_advance_uses (tenant_id, advance_id, payment_id, amount_inr, created_by_name) values (a.tenant_id, a.id, v_pay, v_inr, coalesce(v_me, 'Finance'));
  end if;
end $$;

revoke all on function public.party_advance_add(uuid, text, date, text, numeric, numeric, text, text, text), public.party_advance_void(uuid, text),
  public.party_advance_apply(uuid, uuid, numeric) from public, anon;
grant execute on function public.party_advance_add(uuid, text, date, text, numeric, numeric, text, text, text), public.party_advance_void(uuid, text),
  public.party_advance_apply(uuid, uuid, numeric) to authenticated;

-- 3. the ledger read, with the three gaps closed (same gate and same output shape as 1268, more fields per line)
create or replace function public.party_ledger(p_party uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_t uuid := public.auth_tenant_id();
  p public.parties%rowtype;
  v_docs jsonb := '[]'::jsonb;
  v_zoho text; v_zoho_treat text;
begin
  if v_t is null or p_party is null then raise exception 'Not signed in.'; end if;
  if not (public.is_admin() or public.can('cust.statement.view')) then
    raise exception 'The ledger is for an Admin, or staff with the Customer statement tick.';
  end if;
  select * into p from public.parties where id = p_party and tenant_id = v_t;
  if not found then raise exception 'Party not found.'; end if;

  with inv as (
    select i.id, i.doc_kind, i.type, i.status, i.currency, i.grand_total, i.paid_at, i.paid_amount, i.zoho_invoice_number,
           coalesce(i.invoice_date, i.created_at::date) as d,
           coalesce(i.erp_ref, i.zoho_invoice_number, i.invoice_no, 'Document') as ref,
           coalesce(i.total_inr, i.grand_total * case when coalesce(i.currency, 'INR') = 'INR' then 1 else coalesce(nullif(i.fx_rate, 0), 1) end, 0) as inr,
           f.ref as booking
      from public.invoices i
      left join public.ff_shipments f on f.id = i.ff_shipment_id
     where i.tenant_id = v_t and i.party_id = p_party and i.deleted_at is null and not coalesce(i.is_test, false)
       and coalesce(i.status, '') not in ('Draft', 'Cancelled', 'Void')
       and i.doc_kind in ('Tax Invoice', 'Debit Note', 'Credit Note', 'Vendor Bill')
  ),
  rc as (
    select r.id, r.invoice_id, r.received_on, r.amount, r.tds_amount, r.reference,
           (select s.zoho_payment_id from public.zoho_payment_suggestions s where s.receipt_id = r.id limit 1) as zoho_id
      from public.invoice_receipts r join inv on inv.id = r.invoice_id
     where r.voided_at is null and not coalesce(r.is_test, false)
       and not exists (select 1 from public.party_advance_uses u where u.receipt_id = r.id) -- counted in the advance line
  ),
  vb as (
    select b.id, coalesce(nullif(trim(b.vendor_invoice_no), ''), b.bill_no) as ref, b.bill_no, b.bill_date as d, b.currency, b.amount, b.amount_inr,
           coalesce(b.tds_amount, 0) as tds, b.paid_inr, b.status, f.ref as booking, m.matched_by
      from public.vendor_bills b
      join public.vendor_bill_parties(v_t) m on m.bill_id = b.id and m.party_id = p_party
      left join public.ff_shipments f on f.id = b.ff_shipment_id
     where b.tenant_id = v_t and coalesce(b.status, '') <> 'Rejected'
  ),
  adv as (
    select a.*, public._advance_unapplied(a.id) as unapplied from public.party_advances a
     where a.tenant_id = v_t and a.party_id = p_party and a.voided_at is null
  ),
  docs as (
    -- sales side
    select case inv.doc_kind when 'Tax Invoice' then 'Sales invoice' when 'Debit Note' then 'Debit note' when 'Credit Note' then 'Credit note' else 'Vendor bill' end as kind,
           inv.d as date, inv.ref, inv.booking, inv.currency, inv.grand_total as amount, round(inv.inr, 2) as amount_inr, null::text as utr,
           inv.id, inv.zoho_invoice_number as alt_ref, null::text as zoho_id, null::text as matched_by,
           case when inv.doc_kind in ('Tax Invoice', 'Debit Note') then round(public._invoice_balance(inv.id), 2) end as open_amount, null::numeric as unapplied_inr
      from inv
    union all
    select 'Receipt', rc.received_on, 'Receipt for ' || inv.ref || case when coalesce(rc.tds_amount, 0) > 0 then ' (incl. TDS)' else '' end,
           inv.booking, inv.currency, rc.amount + rc.tds_amount,
           round((rc.amount + rc.tds_amount) * case when coalesce(inv.grand_total, 0) = 0 then 1 else inv.inr / inv.grand_total end, 2), rc.reference,
           rc.id, null, rc.zoho_id, null, null, null
      from rc join inv on inv.id = rc.invoice_id
    union all
    -- an older invoice marked paid with no receipt: one payment line on its paid date
    select 'Receipt', inv.paid_at::date, 'Payment for ' || inv.ref, inv.booking, inv.currency, coalesce(inv.paid_amount, inv.grand_total),
           round(coalesce(inv.paid_amount, inv.grand_total) * case when coalesce(inv.grand_total, 0) = 0 then 1 else inv.inr / inv.grand_total end, 2), null,
           null, null, null, null, null, null
      from inv
     where inv.doc_kind = 'Tax Invoice' and inv.paid_at is not null
       and not exists (select 1 from public.invoice_receipts r where r.invoice_id = inv.id and r.voided_at is null and not coalesce(r.is_test, false))
    union all
    -- purchase side: every bill whose vendor is this party, its TDS and what was paid on it
    select 'Vendor bill', vb.d, vb.ref, vb.booking, vb.currency, vb.amount, round(vb.amount_inr, 2), null,
           vb.id, vb.bill_no, null, vb.matched_by,
           case when vb.status in ('Approved', 'Part paid') then round(vb.amount_inr - vb.tds - coalesce(vb.paid_inr, 0), 2) end, null
      from vb
    union all
    select 'TDS deducted', vb.d, vb.ref, vb.booking, 'INR', vb.tds, round(vb.tds, 2), null, vb.id, vb.bill_no, null, null, null, null
      from vb where vb.tds > 0
    union all
    select 'Payment made', pp.paid_on, 'Payment for ' || vb.ref, vb.booking, 'INR', pp.amount_inr, round(pp.amount_inr, 2), pp.utr,
           pp.id, null, null, null, null, null
      from public.purchase_payments pp join vb on vb.id = pp.bill_id
     where pp.tenant_id = v_t and not exists (select 1 from public.party_advance_uses u where u.payment_id = pp.id)
    union all
    -- advances: their own line, with what is still unapplied
    select case when adv.direction = 'Received' then 'Advance received' else 'Advance paid' end, adv.paid_on,
           'Advance ' || case when adv.direction = 'Received' then 'from' else 'to' end || ' party', null, adv.currency, adv.amount, round(adv.amount_inr, 2), adv.reference,
           adv.id, null, null, null, null, round(adv.unapplied, 2)
      from adv
  )
  select coalesce(jsonb_agg(to_jsonb(docs) order by docs.date, docs.ref), '[]'::jsonb) into v_docs from docs where docs.amount_inr is not null and docs.amount_inr <> 0;

  select l.zoho_contact_id into v_zoho from public.party_zoho_links l where l.party_id = p_party and l.tenant_id = v_t;
  if v_zoho is not null then
    select zc.gst_treatment into v_zoho_treat from public.zoho_contacts zc where zc.tenant_id = v_t and zc.zoho_contact_id = v_zoho;
  end if;

  return jsonb_build_object(
    'party', jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.display_name, ''), p.legal_name), 'legal_name', p.legal_name, 'gstin', p.gstin,
      'customer_type', p.customer_type, 'gst_treatment', p.gst_treatment, 'opening_balance', p.opening_balance, 'opening_balance_date', p.opening_balance_date,
      'linked_agents', (select count(*) from public.agents a where a.party_id = p_party and a.tenant_id = v_t),
      'zoho_contact_id', v_zoho, 'zoho_gst_treatment', v_zoho_treat,
      'can_receive', public._advance_gate('Received'), 'can_pay', public._advance_gate('Paid')),
    'docs', v_docs);
end $$;
revoke all on function public.party_ledger(uuid) from public, anon;
grant execute on function public.party_ledger(uuid) to authenticated;
