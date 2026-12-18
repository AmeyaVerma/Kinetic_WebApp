-- 1270 (Siddharth, 17 Dec): TDS on purchase invoices.
--   His words: "in purchase invoice section, add an option to add TDS in which we have different slabs, which can be added as
--   A name and %. Same tds will be applicable on Purchase invoices".
--   1. tds_slabs: the company's TDS slabs, each a name (e.g. "194C Contractor - company") and a rate %. Everyone in the company
--      can read them (a rate is not a cost or a margin); only those who may edit purchase invoices (acc.payables.edit.use, Admin
--      by default) add, change or switch them off. A slab is never deleted once a bill uses it: switch it off instead.
--   2. vendor_bills gets tds_slab_id, tds_name, tds_rate and tds_amount. The name and rate are copied onto the bill when the slab is
--      picked, so changing a slab later never changes a bill already saved. tds_amount = rate % of the bill's taxable value in INR
--      (amount_inr, before GST: the usual rule), kept in step by a trigger whenever the amount or the rate changes (approval
--      recalculates amount_inr, so TDS follows it).
--   3. set_purchase_tds(p_bill, p_slab): picks a slab on a purchase invoice, or clears it (p_slab null). Same gate as editing the
--      bill (acc.payables.edit.use, Admin by default); a paid (locked) bill cannot change.
--   4. TDS is held back from the vendor, so the amount to pay is amount_inr - tds_amount: record_purchase_payment's balance check,
--      the Paid / locked switch and the payables lists (payables_list, payables_list_nvocc) use that net figure.
-- File only: NOT applied. No begin/commit inside, so the rolled-back proof can wrap it. Undo: 1270_undo.sql.

create table if not exists public.tds_slabs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  name text not null check (length(trim(name)) > 0),
  rate numeric(5,2) not null check (rate >= 0 and rate <= 100),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create unique index if not exists tds_slabs_tenant_name on public.tds_slabs (tenant_id, lower(trim(name)));
alter table public.tds_slabs enable row level security;

drop policy if exists "read tds_slabs" on public.tds_slabs;
create policy "read tds_slabs" on public.tds_slabs for select
  using (tenant_id = (select public.auth_tenant_id()));
drop policy if exists "write tds_slabs" on public.tds_slabs;
create policy "write tds_slabs" on public.tds_slabs for insert
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.payables.edit.use', public.auth_role() = 'admin')));
drop policy if exists "update tds_slabs" on public.tds_slabs;
create policy "update tds_slabs" on public.tds_slabs for update
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.payables.edit.use', public.auth_role() = 'admin')))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.payables.edit.use', public.auth_role() = 'admin')));
grant select, insert, update on public.tds_slabs to authenticated;

alter table public.vendor_bills add column if not exists tds_slab_id uuid references public.tds_slabs(id) on delete set null;
alter table public.vendor_bills add column if not exists tds_name text;
alter table public.vendor_bills add column if not exists tds_rate numeric(5,2);
alter table public.vendor_bills add column if not exists tds_amount numeric(14,2) not null default 0;
comment on column public.vendor_bills.tds_amount is 'TDS held back from the vendor: tds_rate % of amount_inr (taxable, before GST). Pay = amount_inr - tds_amount. 1270.';

create or replace function public.vendor_bills_tds_calc() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  new.tds_amount := round(coalesce(new.amount_inr, 0) * coalesce(new.tds_rate, 0) / 100, 2);
  return new;
end $$;
drop trigger if exists vendor_bills_tds_calc on public.vendor_bills;
create trigger vendor_bills_tds_calc before insert or update of amount_inr, tds_rate on public.vendor_bills
  for each row execute function public.vendor_bills_tds_calc();

create or replace function public.set_purchase_tds(p_bill uuid, p_slab uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b public.vendor_bills%rowtype; s public.tds_slabs%rowtype;
begin
  if not public.acc_gate('acc.payables.edit.use', public.auth_role() = 'admin') then raise exception 'Only an Admin can set TDS on a purchase invoice.' using errcode = 'insufficient_privilege'; end if;
  select * into b from public.vendor_bills where id = p_bill and purchase and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  if b.locked then raise exception 'A paid bill is locked.' using errcode = 'restrict_violation'; end if;
  if p_slab is null then
    update public.vendor_bills set tds_slab_id = null, tds_name = null, tds_rate = null where id = p_bill;
  else
    select * into s from public.tds_slabs where id = p_slab and tenant_id = b.tenant_id;
    if not found then raise exception 'That TDS slab does not exist.' using errcode = 'no_data_found'; end if;
    if not s.active and b.tds_slab_id is distinct from s.id then raise exception 'That TDS slab is switched off.' using errcode = 'restrict_violation'; end if;
    if b.paid_inr > b.amount_inr - round(b.amount_inr * s.rate / 100, 2) + 0.005 then raise exception 'More than the amount after TDS is already paid on this bill.' using errcode = 'restrict_violation'; end if;
    update public.vendor_bills set tds_slab_id = s.id, tds_name = s.name, tds_rate = s.rate where id = p_bill;
  end if;
  perform public.audit_event('PURCHASE_INVOICE_TDS', 'vendor_bills', p_bill, jsonb_build_object('slab', p_slab, 'name', s.name, 'rate', s.rate));
end $$;
revoke all on function public.set_purchase_tds(uuid, uuid) from public, anon;
grant execute on function public.set_purchase_tds(uuid, uuid) to authenticated;

-- 4. pay the net of TDS: patch the live definitions in place (the same one-match rule 0281 used)
create or replace function public._1270_patch(p_fn regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text; v_n int;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
  if v_n <> 1 then raise exception '1270 patch: % matches in % for [%]', v_n, p_fn, left(p_old, 80); end if;
  execute regexp_replace(v_def, v_pat, replace(p_new, '\', '\\'));
end $$;

select public._1270_patch('public.record_purchase_payment(uuid,numeric,text,date)'::regprocedure,
  $p$if b.paid_inr + p_amount_inr > b.amount_inr + 0.005 then raise exception 'That is more than the balance (%).', round(b.amount_inr - b.paid_inr, 2)$p$,
  $p$if b.paid_inr + p_amount_inr > b.amount_inr - coalesce(b.tds_amount, 0) + 0.005 then raise exception 'That is more than the balance after TDS (%).', round(b.amount_inr - coalesce(b.tds_amount, 0) - b.paid_inr, 2)$p$);
select public._1270_patch('public.record_purchase_payment(uuid,numeric,text,date)'::regprocedure,
  $p$status = case when v_paid >= amount_inr - 0.005 then 'Paid' else 'Part paid' end, locked = v_paid >= amount_inr - 0.005,
         paid_at = case when v_paid >= amount_inr - 0.005 then now() else paid_at end$p$,
  $p$status = case when v_paid >= amount_inr - tds_amount - 0.005 then 'Paid' else 'Part paid' end, locked = v_paid >= amount_inr - tds_amount - 0.005,
         paid_at = case when v_paid >= amount_inr - tds_amount - 0.005 then now() else paid_at end$p$);
select public._1270_patch('public.payables_list()'::regprocedure,
  $p$b.amount_inr - b.paid_inr$p$, $p$b.amount_inr - coalesce(b.tds_amount, 0) - b.paid_inr$p$);
select public._1270_patch('public.payables_list_nvocc()'::regprocedure,
  $p$b.amount_inr - b.paid_inr$p$, $p$b.amount_inr - coalesce(b.tds_amount, 0) - b.paid_inr$p$);
drop function public._1270_patch(regprocedure, text, text);
