-- 0270 (8 Dec 2026): the Banks master (account numbers, IFSC, USD account) is for Admin and Finance only. TEST 8 found Documentation, Sales and Ops could read and write it.
--  * master_banks: read and write only for Admin and Finance. Anonymous visitors get no table rights at all.
--  * Credit and debit note PDFs still print the USD bank block for every staff member: they now call bank_for_documents(), a server function that returns ONLY
--    the default bank's printed fields (bank name, USD account, SWIFT) and nothing else. Invoice and SOA PDFs take their bank block from the company settings and
--    the party identity, not from this table, so they are not affected.
begin;

drop policy if exists "read master_banks" on public.master_banks;
create policy "read master_banks" on public.master_banks for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) in ('admin', 'finance'));
drop policy if exists "write master_banks" on public.master_banks;
create policy "write master_banks" on public.master_banks for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) in ('admin', 'finance'))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) in ('admin', 'finance'));
revoke all on public.master_banks from anon;

create or replace function public.bank_for_documents() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare r record;
begin
  if public.auth_role() not in ('admin', 'finance', 'ops', 'sales', 'documentation', 'management') then return null; end if;
  select b.name, b.usd_bank_name, b.usd_account_no, b.usd_swift into r from public.master_banks b
   where b.tenant_id = public.auth_tenant_id() and b.active and b.usd_account_no is not null order by b.is_default desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('name', r.name, 'usd_bank_name', r.usd_bank_name, 'usd_account_no', r.usd_account_no, 'usd_swift', r.usd_swift);
end $$;
revoke all on function public.bank_for_documents() from public, anon;
grant execute on function public.bank_for_documents() to authenticated, service_role;

commit;
