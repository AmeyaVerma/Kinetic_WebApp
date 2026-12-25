-- 2060 · RKS: "Make Receipt" for a paid Tax Invoice (Ameya 19-20 Dec 2026: "add a "Make Receipt" for invoices which are paid for,
-- this should only be done after tax invoice is made and the paid option is done and status of the invoice is paid"; format approved
-- in the task thread, "Build it" 20 Dec 12:08am IST). Applied on live 20 Dec 2026 on Ameya's "Merge". Undo: 2060_undo.sql. Proof: 2060_proof.sql.
--
-- 1. invoice_receipt_docs: one Payment Receipt per invoice, with its number (RKSR + FY + 3 digits, e.g. RKSR2627001), the receipt
--    date and who made it. Making it again (re-print) keeps the same number and date. Nobody writes the table directly.
-- 2. rks_make_receipt(invoice): RKS only; Admin or the Invoices view tick (the same people who get the invoice PDF). Refused unless
--    the invoice is a Tax Invoice, its status is Paid, it is not deleted, and it has at least one payment recorded through Paid that is
--    not voided. Returns the receipt number and date.
-- Invoice terms, invoices and payments are not touched.

create table if not exists public.invoice_receipt_docs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  receipt_no text not null,
  fy_code text not null,
  seq int not null,
  receipt_date date not null,
  made_by uuid,
  made_by_name text,
  made_at timestamptz not null default now(),
  unique (invoice_id),
  unique (tenant_id, receipt_no),
  unique (tenant_id, fy_code, seq)
);
alter table public.invoice_receipt_docs enable row level security;
revoke all on public.invoice_receipt_docs from anon, authenticated;
grant select on public.invoice_receipt_docs to authenticated;
drop policy if exists "read receipt docs" on public.invoice_receipt_docs;
create policy "read receipt docs" on public.invoice_receipt_docs for select to authenticated
  using (tenant_id = (select public.auth_tenant_id())
         and ((select public.auth_role()) = 'admin' or (select public.can('acc.invoices.view'))));

-- why a receipt cannot be made for this invoice (null = it can)
create or replace function public._rks_receipt_blocker(p_id uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare inv public.invoices%rowtype;
begin
  select * into inv from public.invoices where id = p_id;
  if not found then return 'That invoice does not exist.'; end if;
  if not public.is_rks_tenant(inv.tenant_id) then return 'Receipts are made for RKS invoices only.'; end if;
  if inv.deleted_at is not null then return 'This invoice is deleted.'; end if;
  if coalesce(inv.doc_kind, '') <> 'Tax Invoice' then return 'A receipt is made only after the Tax Invoice is made.'; end if;
  if coalesce(inv.status, '') <> 'Paid' then return 'A receipt is made only when the invoice status is Paid. Record the payment with Paid first.'; end if;
  if not exists (select 1 from public.invoice_receipts r where r.invoice_id = inv.id and r.voided_at is null
                  and (coalesce(r.amount, 0) > 0 or coalesce(r.tds_amount, 0) > 0)) then
    return 'No payment is recorded on this invoice. Record it with Paid first.';
  end if;
  return null;
end $$;
revoke all on function public._rks_receipt_blocker(uuid) from public, anon, authenticated;

create or replace function public.rks_make_receipt(p_invoice uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv public.invoices%rowtype; v_block text; d public.invoice_receipt_docs%rowtype; v_today date; v_fy text; v_seq int; v_me text;
begin
  if not (public.auth_role() = 'admin' or public.can('acc.invoices.view')) then
    raise exception 'You do not have access to invoice receipts.' using errcode = 'insufficient_privilege';
  end if;
  select * into inv from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  v_block := public._rks_receipt_blocker(inv.id);
  if v_block is not null then raise exception '%', v_block using errcode = 'restrict_violation'; end if;

  select * into d from public.invoice_receipt_docs where invoice_id = inv.id;
  if found then
    return jsonb_build_object('receipt_no', d.receipt_no, 'receipt_date', d.receipt_date, 'new', false);
  end if;

  -- the number: RKSR + financial year (April to March, India time) + 3 digits, in order per company and year
  v_today := (now() at time zone 'Asia/Kolkata')::date;
  v_fy := case when extract(month from v_today) >= 4
               then to_char(v_today, 'YY') || to_char(v_today + interval '1 year', 'YY')
               else to_char(v_today - interval '1 year', 'YY') || to_char(v_today, 'YY') end;
  perform pg_advisory_xact_lock(hashtext('rks_receipt_no:' || inv.tenant_id::text || ':' || v_fy));
  select coalesce(max(seq), 0) + 1 into v_seq from public.invoice_receipt_docs where tenant_id = inv.tenant_id and fy_code = v_fy;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.invoice_receipt_docs (tenant_id, invoice_id, receipt_no, fy_code, seq, receipt_date, made_by, made_by_name)
  values (inv.tenant_id, inv.id, 'RKSR' || v_fy || lpad(v_seq::text, 3, '0'), v_fy, v_seq, v_today, auth.uid(), v_me)
  returning * into d;
  return jsonb_build_object('receipt_no', d.receipt_no, 'receipt_date', d.receipt_date, 'new', true);
end $$;
revoke all on function public.rks_make_receipt(uuid) from public, anon;
grant execute on function public.rks_make_receipt(uuid) to authenticated;
