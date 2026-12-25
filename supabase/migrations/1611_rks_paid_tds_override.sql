-- 1611 RKS Paid sidebar: payment advice, UTR, TDS declaration and the Admin override (Ameya, 19 Dec 2026).
-- His rules, in his words: "please make sure we cannot mark paid or create tax invoice without upload payment advise, utr no and
-- TDS declaration (if tds is cut)" and "admin can approve making a tax invoice without a tds declaration or payment, but itll come up on
-- the NO TDS DECLARATION RECEIVED and NO PAYMENT RECEIVED list too". He chose to keep the override.
--   1. invoices: four override columns (when, who, name, reason), set only through rks_tax_override (Admin, with a reason).
--   2. invoice_receipts (RKS only): every new receipt with cash needs a reference (UTR, cheque no. or cash receipt no.) and the payment
--      advice file, whatever the mode. Older receipts are not touched.
--   3. _rks_pay_missing(invoice): what still stands between an RKS invoice and "paid": Payment pending, Payment advice pending,
--      UTR pending, TDS declaration pending. rks_tax_invoice_check(invoice) adds the booking papers still missing (the 1530 list) and the
--      override, for the hover on a greyed Create Tax Invoice.
--   4. create_tax_invoice (RKS): refuses while anything in that list is missing, unless an Admin override is on the draft. The papers
--      check (1530) still applies to everyone. Kinetic and Fedrex keep the 1520 TDS letter check as it was.
--   5. record_receipt and a new trigger on the TDS letter: on RKS an invoice turns Paid only once it is settled and, where TDS was cut,
--      the TDS declaration is on the booking. Until then it reads "TDS declaration pending".
--   6. invoice_tds_block: a Tax Invoice made with the Admin override can be viewed and downloaded.
--   7. rks_invoice_report and rks_booking_pay_status: a settled invoice waiting for the TDS declaration is not Paid.
--   8. rks_pay_gaps: the rows for "No payment received" and "No TDS declaration received" in Invoicing > Reports.
-- Kinetic and Fedrex: unchanged (every new rule checks the tenant is RKS).

-- 1) override columns
alter table public.invoices
  add column if not exists tax_override_at timestamptz,
  add column if not exists tax_override_by uuid,
  add column if not exists tax_override_by_name text,
  add column if not exists tax_override_reason text;

create or replace function public._rks_tenant(p_tenant uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tenants t where t.id = p_tenant and t.name ilike 'rks%')
$$;
revoke all on function public._rks_tenant(uuid) from public, anon, authenticated;

-- the override columns change only inside rks_tax_override
create or replace function public.guard_rks_tax_override()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('app.rks_tax_override', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    if new.tax_override_at is not null or new.tax_override_by is not null or new.tax_override_reason is not null then
      raise exception 'Only an Admin can allow a Tax Invoice without payment or TDS declaration, with a reason.' using errcode = 'insufficient_privilege';
    end if;
    return new;
  end if;
  if (new.tax_override_at, new.tax_override_by, new.tax_override_by_name, new.tax_override_reason)
     is distinct from (old.tax_override_at, old.tax_override_by, old.tax_override_by_name, old.tax_override_reason) then
    raise exception 'Only an Admin can allow a Tax Invoice without payment or TDS declaration, with a reason.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
drop trigger if exists zz_guard_rks_tax_override on public.invoices;
create trigger zz_guard_rks_tax_override before insert or update on public.invoices
  for each row execute function public.guard_rks_tax_override();

-- 2) RKS receipts: reference and payment advice on every receipt with cash
create or replace function public.guard_rks_receipt()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not public._rks_tenant(new.tenant_id) or coalesce(new.amount, 0) <= 0 then return new; end if;
  if coalesce(trim(new.reference), '') = '' then
    raise exception 'Enter the UTR / reference no. (for cash, the cash receipt no.). A payment is not marked without it.' using errcode = 'restrict_violation';
  end if;
  if coalesce(trim(new.proof_path), '') = '' then
    raise exception 'Upload the payment advice (screenshot or PDF). A payment is not marked without it.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_rks_receipt on public.invoice_receipts;
create trigger aa_guard_rks_receipt before insert on public.invoice_receipts
  for each row execute function public.guard_rks_receipt();

-- 3) what is missing on an RKS invoice
create or replace function public._rks_pay_missing(p_inv uuid)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare i public.invoices%rowtype; m text[] := '{}'; v_cash int; v_noadv int; v_noref int;
begin
  select * into i from public.invoices where id = p_inv;
  if not found then return m; end if;
  select count(*) filter (where r.amount > 0),
         count(*) filter (where r.amount > 0 and coalesce(trim(r.proof_path), '') = ''),
         count(*) filter (where r.amount > 0 and coalesce(trim(r.reference), '') = '')
    into v_cash, v_noadv, v_noref
    from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null;
  if v_cash = 0 or public._invoice_balance(i.id) > 0.005 then m := m || 'Payment pending'::text; end if;
  if v_cash = 0 or v_noadv > 0 then m := m || 'Payment advice pending'::text; end if;
  if v_cash = 0 or v_noref > 0 then m := m || 'UTR pending'::text; end if;
  if public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id) then m := m || 'TDS declaration pending'::text; end if;
  return m;
end $$;
revoke all on function public._rks_pay_missing(uuid) from public, anon, authenticated;

-- for the hover on a greyed Create Tax Invoice (staff logins, own company, RKS only)
create or replace function public.rks_tax_invoice_check(p_invoice uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare i public.invoices%rowtype; v_docs jsonb; v_d text[] := '{}';
begin
  if auth.uid() is null or public.auth_role() in ('customer', 'agent') then return null; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found or not public._rks_tenant(i.tenant_id) or i.type <> 'AR' then return null; end if;
  if coalesce(i.doc_kind, 'Proforma') = 'Proforma' and i.ff_shipment_id is not null then
    v_docs := public._ff_docs_missing(i.ff_shipment_id, i.party_id);
    if v_docs is not null and jsonb_typeof(v_docs -> 'missing') = 'array' then
      select coalesce(array_agg(x || ' pending'), '{}') into v_d from jsonb_array_elements_text(v_docs -> 'missing') x;
    end if;
  end if;
  return jsonb_build_object(
    'missing', to_jsonb(public._rks_pay_missing(i.id)),
    'docs', to_jsonb(v_d),
    'balance', public._invoice_balance(i.id),
    'tds_cut', public._tds_job_cut(i.tenant_id, i.ff_shipment_id, i.booking_id),
    'letter_in', public._tds_letter_in(i.tenant_id, i.ff_shipment_id, i.booking_id),
    'override', case when i.tax_override_at is null then null
                     else jsonb_build_object('at', i.tax_override_at, 'by', i.tax_override_by_name, 'reason', i.tax_override_reason) end);
end $$;
revoke all on function public.rks_tax_invoice_check(uuid) from public, anon;
grant execute on function public.rks_tax_invoice_check(uuid) to authenticated;

-- Admin: allow (or take back) a Tax Invoice without payment or TDS declaration, with a reason
create or replace function public.rks_tax_override(p_invoice uuid, p_reason text, p_allow boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.invoices%rowtype; v_me text;
begin
  if public.auth_role() is distinct from 'admin' then
    raise exception 'Only an Admin can allow a Tax Invoice without payment or TDS declaration.' using errcode = 'insufficient_privilege';
  end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id() and deleted_at is null for update;
  if not found or not public._rks_tenant(i.tenant_id) or i.type <> 'AR' then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(i.doc_kind, 'Proforma') <> 'Proforma' or i.locked_at is not null then
    raise exception 'The Tax Invoice is already made.' using errcode = 'restrict_violation';
  end if;
  if p_allow and length(coalesce(trim(p_reason), '')) < 3 then raise exception 'Write the reason.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.rks_tax_override', '1', true);
  if p_allow then
    update public.invoices set tax_override_at = now(), tax_override_by = auth.uid(), tax_override_by_name = coalesce(v_me, 'Admin'), tax_override_reason = trim(p_reason)
     where id = i.id;
  else
    update public.invoices set tax_override_at = null, tax_override_by = null, tax_override_by_name = null, tax_override_reason = null where id = i.id;
  end if;
  perform set_config('app.rks_tax_override', '', true);
  return jsonb_build_object('allowed', p_allow, 'missing', to_jsonb(public._rks_pay_missing(i.id)));
end $$;
revoke all on function public.rks_tax_override(uuid, text, boolean) from public, anon;
grant execute on function public.rks_tax_override(uuid, text, boolean) to authenticated;

-- 4) create_tax_invoice: RKS needs the whole list (or the override); others keep the 1520 TDS letter check
do $$
declare d text; n text; i int; j int;
  a1 text := 'and public._tds_letter_pending(inv.tenant_id, inv.ff_shipment_id, inv.booking_id) then';
  k1 text := '  -- 1610: RKS, the draft must be paid';
  k2 text := '  select * into cs from public.company_settings where tenant_id = inv.tenant_id;';
  a3 text := '     and public._invoice_balance(inv.id) <= 0.005 then';
begin
  d := pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure);
  if position('-- 1611:' in d) > 0 then raise notice '1611: create_tax_invoice already patched'; return; end if;
  i := position(k1 in d); j := position(k2 in d);
  if position(a1 in d) = 0 or position(a3 in d) = 0 or i = 0 or j <= i then
    raise exception '1611: create_tax_invoice text not as expected; nothing changed';
  end if;
  n := left(d, i - 1) || $x$  -- 1611: RKS, the draft needs payment in full, payment advice, UTR and (where TDS was cut) the TDS declaration, unless an Admin allowed it
  if inv.type = 'AR' and coalesce(inv.doc_kind, 'Proforma') = 'Proforma' and public._rks_tenant(inv.tenant_id) and inv.tax_override_at is null then
    declare v_miss text[] := public._rks_pay_missing(inv.id);
    begin
      if cardinality(v_miss) > 0 then
        raise exception 'Not ready for a Tax Invoice: %. Mark it paid with the payment advice and UTR (and the TDS declaration if TDS was cut), or ask an Admin to allow it.',
          array_to_string(v_miss, ', ') using errcode = 'restrict_violation';
      end if;
    end;
  end if;
$x$ || substr(d, j);
  n := replace(n, a1, 'and public._tds_letter_pending(inv.tenant_id, inv.ff_shipment_id, inv.booking_id) and not public._rks_tenant(inv.tenant_id) then');
  n := replace(n, a3, '     and public._invoice_balance(inv.id) <= 0.005 -- 1611: on RKS only once nothing is missing' || chr(10) ||
    '     and (not public._rks_tenant(inv.tenant_id) or cardinality(public._rks_pay_missing(inv.id)) = 0) then');
  execute n;
end $$;

-- 5) record_receipt: on RKS the invoice turns Paid only once any TDS cut has its declaration
do $$
declare d text; n text;
  a1 text := '  if v_bal <= 0.005 and not v_pf then';
  a2 text := '''paid'', v_bal <= 0.005,';
begin
  d := pg_get_functiondef('public.record_receipt(uuid, date, numeric, text, text, numeric, text, text, text, text)'::regprocedure);
  if position('-- 1611:' in d) > 0 then raise notice '1611: record_receipt already patched'; return; end if;
  if position(a1 in d) = 0 or position(a2 in d) = 0 then raise exception '1611: record_receipt text not as expected; nothing changed'; end if;
  n := replace(d, a1, '  -- 1611: on RKS, not Paid while the TDS declaration is pending' || chr(10) ||
    '  if v_bal <= 0.005 and not v_pf and not (public._rks_tenant(i.tenant_id) and public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id)) then');
  n := replace(n, a2, '''paid'', v_bal <= 0.005 and not (public._rks_tenant(i.tenant_id) and public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id)),');
  execute n;
end $$;

-- when the TDS declaration arrives, settled RKS Tax Invoices on that booking turn Paid
create or replace function public.rks_tds_letter_paid_trg()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.slot <> 'TDS_LETTER' or new.deleted_at is not null or new.ff_shipment_id is null or not public._rks_tenant(new.tenant_id) then return new; end if;
  update public.invoices i set paid_at = now(), status = 'Paid', paid_marked_by = coalesce(i.paid_marked_by, 'TDS declaration'), paid_approved_by = coalesce(i.paid_approved_by, 'TDS declaration'),
         paid_amount = (select sum(r.amount) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null)
   where i.tenant_id = new.tenant_id and i.ff_shipment_id = new.ff_shipment_id and i.type = 'AR' and i.deleted_at is null
     and i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Paid', 'Cancelled', 'Void', 'Draft')
     and exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null)
     and public._invoice_balance(i.id) <= 0.005
     and not public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id);
  return new;
end $$;
drop trigger if exists zz_rks_tds_letter_paid on public.ff_doc_files;
create trigger zz_rks_tds_letter_paid after insert on public.ff_doc_files
  for each row execute function public.rks_tds_letter_paid_trg();

-- 6) invoice_tds_block: an Admin-allowed Tax Invoice can be viewed and downloaded
do $$
declare d text; n text;
  a1 text := '  if not public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id) then return null; end if;';
begin
  d := pg_get_functiondef('public.invoice_tds_block(uuid)'::regprocedure);
  if position('-- 1611:' in d) > 0 then raise notice '1611: invoice_tds_block already patched'; return; end if;
  if position(a1 in d) = 0 then raise exception '1611: invoice_tds_block text not as expected; nothing changed'; end if;
  n := replace(d, a1, a1 || chr(10) || '  if i.tax_override_at is not null then return null; end if; -- 1611: an Admin allowed this Tax Invoice');
  execute n;
end $$;

-- 7) reports: settled but waiting for the TDS declaration is not Paid
create or replace function public.rks_invoice_report(p_include_test boolean default false)
returns table(
  invoice_id uuid, invoice_ref text, doc text, invoice_date date, due_date date, party_id uuid, party_name text, currency text,
  total numeric, cash numeric, tds numeric, balance numeric, pay_status text, days_past_due integer, last_paid_on date, utrs text,
  ff_shipment_id uuid, booking_ref text, shipper text, consignee text, pol text, pod text, container_nos text, hbl_no text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_t is null or not public.acc_gate('acc.invoices.view', public.can_read_accounts()) then return; end if;
  return query
  with inv as (
    select i.id, coalesce(i.erp_ref, i.invoice_no) as ref, case when i.doc_kind = 'Proforma' then 'Draft' else 'Tax Invoice' end as doc, i.invoice_date, i.due_date, i.party_id, i.party_name, i.currency, i.ff_shipment_id,
           coalesce(i.grand_total, i.total_inr, 0) + public._note_adjust(i.id) as tot,
           -- paid outside the receipts (an older Mark as paid, or Zoho says Paid) counts as paid in full
           (coalesce(i.status, '') = 'Paid' or coalesce(i.zoho_status, '') = 'Paid') as paid_flag,
           public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id) as tds_wait
      from public.invoices i
     where i.tenant_id = v_t and i.type = 'AR' and i.deleted_at is null
       and ((i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft'))
         or (i.doc_kind = 'Proforma' and i.made_in_erp and coalesce(i.status, '') not in ('Cancelled', 'Void')))
       and (p_include_test or not coalesce(i.is_test, false))),
  r as (
    select x.invoice_id, coalesce(sum(x.amount), 0) as cash, coalesce(sum(x.tds_amount), 0) as tds, max(x.received_on) as last_on,
           string_agg(distinct nullif(trim(x.reference), ''), ', ') as utrs
      from public.invoice_receipts x
     where x.tenant_id = v_t and x.voided_at is null and x.invoice_id in (select id from inv)
     group by x.invoice_id),
  c as (
    select k.ff_shipment_id, string_agg(k.container_no, ', ' order by k.container_no) as nos
      from public.ff_containers k
     where k.tenant_id = v_t and coalesce(trim(k.container_no), '') <> '' and k.ff_shipment_id in (select inv.ff_shipment_id from inv)
     group by k.ff_shipment_id),
  b as (
    select inv.*, coalesce(r.cash, 0) as cash, coalesce(r.tds, 0) as tds, r.last_on, r.utrs,
           case when inv.paid_flag then 0 else greatest(round(inv.tot - coalesce(r.cash, 0) - coalesce(r.tds, 0), 2), 0) end as bal,
           v_today - coalesce(inv.due_date, inv.invoice_date) as d
      from inv left join r on r.invoice_id = inv.id)
  select b.id, b.ref, b.doc, b.invoice_date, b.due_date, b.party_id, b.party_name, b.currency,
         b.tot, b.cash, b.tds, b.bal,
         case when b.bal <= 0.005 and b.tds_wait and not b.paid_flag then 'TDS declaration pending' -- 1611
              when b.bal <= 0.005 then 'Paid'
              when b.cash + b.tds > 0.005 then 'Part paid'
              when b.d > 0 then 'Overdue'
              else 'Pending' end,
         case when b.bal <= 0.005 then 0 else greatest(b.d, 0) end,
         b.last_on, b.utrs,
         b.ff_shipment_id, s.ref, nullif(trim(s.shipper), ''), nullif(trim(s.consignee), ''),
         nullif(trim(coalesce(s.port_of_loading, s.origin)), ''), nullif(trim(coalesce(s.fpod, s.destination)), ''), c.nos, nullif(trim(s.hbl_no), '')
    from b
    left join public.ff_shipments s on s.id = b.ff_shipment_id and s.tenant_id = v_t
    left join c on c.ff_shipment_id = b.ff_shipment_id
   order by b.invoice_date desc, b.ref desc;
end $$;
revoke all on function public.rks_invoice_report(boolean) from public, anon;
grant execute on function public.rks_invoice_report(boolean) to authenticated;

create or replace function public.rks_booking_pay_status(p_ids uuid[])
returns table(ff_shipment_id uuid, pay_status text, invoices integer)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or p_ids is null then return; end if;
  if exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('customer', 'agent')) then return; end if;
  return query
  with s as (
    select x.id from public.ff_shipments x where x.tenant_id = v_t and x.id = any (p_ids)),
  inv as (
    select i.ff_shipment_id as sid,
           (coalesce(i.status, '') = 'Paid' or coalesce(i.zoho_status, '') = 'Paid'
             or (coalesce(i.grand_total, i.total_inr, 0) + public._note_adjust(i.id) - public._invoice_settled(i.id) <= 0.005
                 and not public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id))) as paid -- 1611
      from public.invoices i
     where i.tenant_id = v_t and i.ff_shipment_id in (select id from s) and i.type = 'AR' and i.deleted_at is null
       and ((i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft'))
         or (i.doc_kind = 'Proforma' and i.made_in_erp and coalesce(i.status, '') not in ('Cancelled', 'Void'))))
  select s.id,
         case when count(inv.sid) = 0 then 'Not invoiced' when bool_and(inv.paid) then 'Paid' else 'Pending' end,
         count(inv.sid)::integer
    from s left join inv on inv.sid = s.id
   group by s.id;
end $$;
revoke all on function public.rks_booking_pay_status(uuid[]) from public, anon;
grant execute on function public.rks_booking_pay_status(uuid[]) to authenticated;

-- 8) the two lists: every RKS draft or Tax Invoice with something missing, or made with the Admin override
create or replace function public.rks_pay_gaps(p_include_test boolean default false)
returns table(
  invoice_id uuid, invoice_ref text, doc text, invoice_date date, party_id uuid, party_name text, currency text, total numeric, balance numeric,
  tds numeric, missing text[], override_at timestamptz, override_by text, override_reason text, ff_shipment_id uuid, booking_ref text, last_paid_on date)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public._rks_tenant(v_t) or not public.acc_gate('acc.invoices.view', public.can_read_accounts()) then return; end if;
  return query
  with inv as (
    select i.*, public._rks_pay_missing(i.id) as miss
      from public.invoices i
     where i.tenant_id = v_t and i.type = 'AR' and i.deleted_at is null
       and ((i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft', 'Paid') and coalesce(i.zoho_status, '') <> 'Paid')
         or (i.doc_kind = 'Proforma' and i.made_in_erp and coalesce(i.status, '') not in ('Cancelled', 'Void')))
       and (p_include_test or not coalesce(i.is_test, false))),
  r as (
    select x.invoice_id, coalesce(sum(x.tds_amount), 0) as tds, max(x.received_on) as last_on
      from public.invoice_receipts x where x.tenant_id = v_t and x.voided_at is null and x.invoice_id in (select id from inv)
     group by x.invoice_id)
  select inv.id, coalesce(inv.erp_ref, inv.invoice_no), case when inv.doc_kind = 'Proforma' then 'Draft' else 'Tax Invoice' end, inv.invoice_date,
         inv.party_id, inv.party_name, inv.currency, coalesce(inv.grand_total, inv.total_inr, 0) + public._note_adjust(inv.id),
         public._invoice_balance(inv.id), coalesce(r.tds, 0), inv.miss,
         inv.tax_override_at, inv.tax_override_by_name, inv.tax_override_reason, inv.ff_shipment_id, s.ref, r.last_on
    from inv
    left join r on r.invoice_id = inv.id
    left join public.ff_shipments s on s.id = inv.ff_shipment_id and s.tenant_id = v_t
   where cardinality(inv.miss) > 0 or inv.tax_override_at is not null
   order by inv.invoice_date desc;
end $$;
revoke all on function public.rks_pay_gaps(boolean) from public, anon;
grant execute on function public.rks_pay_gaps(boolean) to authenticated;

-- 9) Payments received (Ameya 19 Dec: "Payments received report" and "who pays with tds and who pays without"): one row per live receipt
--    on an RKS draft or Tax Invoice, with the booking's POL and POD, the UTR, whether the payment advice is on file and whether TDS was cut.
create or replace function public.rks_receipts_report(p_include_test boolean default false)
returns table(
  receipt_id uuid, received_on date, invoice_id uuid, invoice_ref text, doc text, party_id uuid, party_name text, currency text,
  amount numeric, tds numeric, tds_auto boolean, mode text, reference text, has_advice boolean, recorded_by text,
  ff_shipment_id uuid, booking_ref text, pol text, pod text, tds_letter_in boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public._rks_tenant(v_t) or not public.acc_gate('acc.invoices.view', public.can_read_accounts()) then return; end if;
  return query
  select r.id, r.received_on, i.id, coalesce(i.erp_ref, i.invoice_no), case when i.doc_kind = 'Proforma' then 'Draft' else i.doc_kind end,
         i.party_id, i.party_name, coalesce(r.currency, i.currency), coalesce(r.amount, 0), coalesce(r.tds_amount, 0), coalesce(r.tds_auto, false),
         r.mode, r.reference, coalesce(trim(r.proof_path), '') <> '', r.created_by_name,
         i.ff_shipment_id, s.ref, nullif(trim(coalesce(s.port_of_loading, s.origin)), ''), nullif(trim(coalesce(s.fpod, s.destination)), ''),
         case when coalesce(r.tds_amount, 0) > 0 then public._tds_letter_in(i.tenant_id, i.ff_shipment_id, i.booking_id) end
    from public.invoice_receipts r
    join public.invoices i on i.id = r.invoice_id
    left join public.ff_shipments s on s.id = i.ff_shipment_id and s.tenant_id = v_t
   where r.tenant_id = v_t and r.voided_at is null and i.type = 'AR' and i.deleted_at is null
     and coalesce(i.status, '') not in ('Cancelled', 'Void')
     and (p_include_test or not coalesce(r.is_test, false))
   order by r.received_on desc, r.created_at desc;
end $$;
revoke all on function public.rks_receipts_report(boolean) from public, anon;
grant execute on function public.rks_receipts_report(boolean) to authenticated;
