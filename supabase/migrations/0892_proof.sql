-- Rolled-back proof for 0892. Run from supabase/migrations with psql as the owner. Nothing is kept.
begin;
\i 0892_invoice_due_date_from_credit_days.sql
select 'trigger present' as check, count(*) = 1 as ok from pg_trigger where tgname = 'ab_invoice_due_from_credit_days' and not tgisinternal;
select 'staff cannot call party_credit_days' as check, not has_function_privilege('authenticated', 'public.party_credit_days(uuid)', 'execute') as ok;
-- an unlocked RKS Proforma for a party with 30 credit days, saved with due = invoice date, comes out due 30 days later
do $$
declare inv record; got date;
begin
  select i.* into inv from public.invoices i where i.type = 'AR' and i.doc_kind = 'Proforma' and i.locked_at is null and i.party_id is not null
     and public.is_rks_tenant(i.tenant_id) and i.deleted_at is null limit 1;
  if inv.id is null then raise notice 'no unlocked RKS Proforma; skipped'; return; end if;
  update public.parties set credit_limit_days = 30 where id = inv.party_id;
  update public.invoices set due_date = invoice_date where id = inv.id returning due_date into got;
  raise notice 'due % for invoice date %', got, inv.invoice_date;
  if got is distinct from inv.invoice_date + 30 then raise exception 'PROOF FAILED: due date %', got; end if;
  -- a later due date someone chose stays
  update public.invoices set due_date = invoice_date + 45 where id = inv.id returning due_date into got;
  if got is distinct from inv.invoice_date + 45 then raise exception 'PROOF FAILED: chosen due date overwritten'; end if;
end $$;
rollback;
