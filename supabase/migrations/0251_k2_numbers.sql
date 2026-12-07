-- 0251 (Kinetic K2: Numbers). APPLIED 7 Dec 2026 on Ameya's yes (as k2_numbers_0251). Written 7 Dec 2026.
-- RKS is live: every change below is either Kinetic-only data or guarded so RKS keeps its exact numbers.
--   RKS booking numbers RKSF..., RKS PF/CN/DN counters (rks_pf/cn/dn) and the RKS invoice flow are NOT touched.

-- K2-1. Number prefixes come from company settings, not from code.
alter table public.company_settings
  add column if not exists ff_booking_series text,
  add column if not exists proforma_series text,
  add column if not exists credit_note_series text,
  add column if not exists debit_note_series text;

update public.company_settings cs set
  ff_booking_series = 'KLF', invoice_series = 'KLINV', proforma_series = 'KLPF', credit_note_series = 'KLCN', debit_note_series = 'KLDN'
where cs.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid;
update public.company_settings cs set ff_booking_series = 'RKSF'
where cs.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid;

-- K2-2. Kinetic invoice counter KLF (value 5) becomes KLINV and never restarts in April (key 'ALL'). KLF is freed for FF bookings.
--       The one existing record KLF2627000002 (a test Zoho record) takes the new prefix so no two documents share a number.
update public.document_sequences
   set series = 'KLINV', fy_code = 'ALL'
 where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and series = 'KLF'
   and not exists (select 1 from public.document_sequences x where x.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and x.series = 'KLINV' and x.fy_code = 'ALL');
alter table public.invoices add column if not exists proforma_no text;
do $$
begin
  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices
     set series = 'KLINV', invoice_no = 'KLINV' || substr(invoice_no, 4)
   where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and series = 'KLF' and invoice_no like 'KLF%';
  perform set_config('app.erp_invoice_fn', '', true);
end $$;

-- K2-3. Zoho-record invoice numbers (create_invoice_record / create_ff_invoice_record): continuing for Kinetic, FY-keyed as before for RKS.
create or replace function public.allocate_invoice_number(p_series text)
returns table(seq integer, invoice_no text) language plpgsql security definer set search_path to 'public' as $$
declare
  v_fy  text := public.fy_code();
  v_key text;
  v_seq integer;
begin
  if public.auth_tenant_id() is null then raise exception 'no company in session'; end if;
  if p_series is null or length(trim(p_series)) = 0 then raise exception 'an invoice series is required'; end if;
  v_key := case when public.is_rks_tenant(public.auth_tenant_id()) then v_fy else 'ALL' end;
  v_seq := public.next_document_number(p_series, v_key);
  seq := v_seq;
  invoice_no := upper(trim(p_series)) || v_fy || lpad(v_seq::text, 6, '0');
  return next;
end $$;

-- K2-4. FF booking number: the database gives it, from the company's own prefix (RKS RKSF, Kinetic KLF), FY inside the number,
--       counter restarts each April. RKS behaviour is identical (prefix RKSF, same counter).
create or replace function public.assign_ff_ref() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_fy text := public.fy_code(); v_ref text; n int; v_pre text;
begin
  if new.parent_id is not null then return new; end if;
  select coalesce(nullif(trim(cs.ff_booking_series), ''), case when t.name ilike 'rks%' then 'RKSF' else 'KLF' end)
    into v_pre from public.tenants t left join public.company_settings cs on cs.tenant_id = t.id where t.id = new.tenant_id;
  if v_pre is null then return new; end if;
  if tg_op = 'UPDATE' then
    if new.ref is distinct from old.ref and old.ref ~ ('^' || v_pre || '\d{10}$') then raise exception 'A booking number never changes.' using errcode = 'restrict_violation'; end if;
    return new;
  end if;
  loop
    n := public.next_document_number('ff_shipment', v_fy);
    v_ref := v_pre || v_fy || lpad(n::text, 6, '0');
    exit when not exists (select 1 from public.ff_shipments where tenant_id = new.tenant_id and ref = v_ref);
  end loop;
  new.ref := v_ref;
  return new;
end $$;
revoke execute on function public.assign_ff_ref() from public, anon, authenticated;

-- K2-5. Kinetic invoices made in the ERP (save_invoice, non-RKS branch; fy_code already defaults to the current FY): Proforma KLPF, Credit Note KLCN, Debit Note KLDN, each
--       a continuing counter (never resets in April). The RKS branch is left exactly as it is.
do $$
declare d text; nd text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.proname = 'save_invoice' and p.pronamespace = 'public'::regnamespace;
  nd := replace(d, $a$      v_pre := 'ERP';
      v_n := public.next_document_number('erp_invoice');
      v_no := 'ERP-' || lpad(v_n::text, 4, '0');$a$,
$b$      v_pre := case v_kind when 'Proforma' then coalesce(nullif(cs.proforma_series, ''), 'KLPF') when 'Credit Note' then coalesce(nullif(cs.credit_note_series, ''), 'KLCN') else coalesce(nullif(cs.debit_note_series, ''), 'KLDN') end;
      v_n := public.next_document_number(v_pre, 'ALL');
      v_no := v_pre || v_fy || lpad(v_n::text, 6, '0');$b$);
  if nd = d then raise exception 'save_invoice: non-RKS numbering block not found'; end if;
  execute nd;
end $$;

-- K2-6. Kinetic Tax Invoice: when Finance creates the Tax Invoice from a Proforma, it takes the next KLINV number
--       (continuing). The Proforma number is kept in proforma_no. RKS: unchanged (its Tax Invoice number comes from Zoho).
do $$
declare d text; nd text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.proname = 'create_tax_invoice' and p.pronamespace = 'public'::regnamespace;
  nd := replace(d, 'v_over boolean; v_rks boolean;', 'v_over boolean; v_rks boolean; v_isr text; v_isq int; v_ino text;');
  if nd = d then raise exception 'create_tax_invoice: declare line not found'; end if;
  d := nd;
  nd := replace(d, $a$  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices set$a$,
$b$  perform set_config('app.erp_invoice_fn', '1', true);
  if not v_rks and inv.doc_kind = 'Proforma' then
    v_isr := coalesce(nullif(cs.invoice_series, ''), 'KLINV');
    v_isq := public.next_document_number(v_isr, 'ALL');
    v_ino := upper(v_isr) || public.fy_code() || lpad(v_isq::text, 6, '0');
    update public.invoices set proforma_no = inv.invoice_no, invoice_no = v_ino, erp_ref = v_ino, series = upper(v_isr), seq = v_isq, fy_code = public.fy_code()
     where id = inv.id;
  end if;
  update public.invoices set$b$);
  if nd = d then raise exception 'create_tax_invoice: update block not found'; end if;
  execute nd;
end $$;

-- K2-7. BL number register: every BL number ever allocated is written down once, never reused. A deleted BL stays in the register as
--       "voided", so a gap in the series is always explained. A BL's number is fixed at creation (Original/Draft does not change it).
create table if not exists public.bl_number_register (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  bl_number text not null,
  booking_id uuid,
  bl_id uuid,
  allocated_at timestamptz not null default now(),
  allocated_by text,
  voided_at timestamptz,
  void_note text,
  unique (tenant_id, bl_number)
);
alter table public.bl_number_register enable row level security;
create policy "staff read bl register" on public.bl_number_register for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) in ('admin', 'finance', 'ops', 'documentation', 'management', 'mnr'));
revoke all on public.bl_number_register from anon;
revoke insert, update, delete on public.bl_number_register from authenticated;
grant select on public.bl_number_register to authenticated;

insert into public.bl_number_register (tenant_id, bl_number, booking_id, bl_id, allocated_at, allocated_by)
select b.tenant_id, b.bl_number, b.booking_id, b.id, coalesce(b.created_at, now()), b.created_by
from public.bls b where b.bl_number is not null and b.tenant_id is not null
on conflict (tenant_id, bl_number) do nothing;

create or replace function public.bl_register_trg() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then
    if new.bl_number is not null then
      insert into public.bl_number_register (tenant_id, bl_number, booking_id, bl_id, allocated_by)
      values (new.tenant_id, new.bl_number, new.booking_id, new.id, new.created_by);
    end if;
    return new;
  elsif tg_op = 'UPDATE' then
    if old.bl_number is not null and new.bl_number is distinct from old.bl_number then
      raise exception 'A BL number never changes once it is given.' using errcode = 'restrict_violation';
    end if;
    if old.bl_number is null and new.bl_number is not null then
      insert into public.bl_number_register (tenant_id, bl_number, booking_id, bl_id, allocated_by)
      values (new.tenant_id, new.bl_number, new.booking_id, new.id, new.created_by);
    end if;
    return new;
  else
    if old.bl_number is not null then
      update public.bl_number_register set voided_at = now(), void_note = 'BL deleted' where tenant_id = old.tenant_id and bl_number = old.bl_number;
    end if;
    return old;
  end if;
end $$;
revoke execute on function public.bl_register_trg() from public, anon, authenticated;
drop trigger if exists bl_register_trg on public.bls;
create trigger bl_register_trg after insert or update or delete on public.bls for each row execute function public.bl_register_trg();
