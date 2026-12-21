-- 2600 (Siddharth, 21 Dec: "make Kinetic match RKS in full ... invoicing, receipts"): Kinetic takes payments the RKS way.
-- NOT RUN. Written on the side branch claude/kinetic-rks-parity-21dec; run only on Siddharth's yes, before that branch's
-- receipts screens go live (the branch opens the RKS Paid sidebar, Make Receipt and pay-first at Kinetic; without this they are refused).
--
-- What changes, for Kinetic (kl_tenant) as for RKS; RKS and Fedrex behave exactly as before:
--   1. Paid sidebar: a payment needs the UTR / reference and the payment advice (guard_rks_receipt), with the RKS tax-invoice check,
--      Admin override and the TDS declaration (record_receipt, rks_tax_invoice_check, rks_tax_override, rks_tds_letter_paid_trg).
--   2. Make Receipt: the Payment Receipt PDF for a paid Tax Invoice (_rks_receipt_blocker, rks_make_receipt). Kinetic's numbers are
--      KLR + FY + 3 digits (KLR2627001), its own series; RKS keeps RKSR2627001.
--   3. Pay first: a sales proforma becomes a Tax Invoice only once it is paid in full with advice and UTR (and the TDS declaration where
--      TDS was cut), unless an Admin allows it (create_tax_invoice 1611 block). This covers Kinetic's NVOCC proformas too.
--   4. Receipts and payment-gap reports in Finance (rks_receipts_report, rks_pay_gaps).
-- Kinetic's invoice numbers (KLINV...), its NVOCC docs-missing check (1750) and the RKS invoice numbers are untouched.
--
-- How: each listed function is re-created from its live definition with the RKS-only test swapped for _rks_pay_rules(tenant),
-- which is true for RKS and for Kinetic. The live definitions are first copied to _kl_2600_backup, which 2600_undo.sql puts back.
-- Every swap must change the function, or the whole script stops and nothing is changed.

begin;

create or replace function public._rks_pay_rules(p_tenant uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public._rks_tenant(p_tenant) or public.kl_tenant(p_tenant)
$$;
revoke all on function public._rks_pay_rules(uuid) from public, anon;
grant execute on function public._rks_pay_rules(uuid) to authenticated;

create table if not exists public._kl_2600_backup (fn text primary key, def text not null, saved_at timestamptz not null default now());
revoke all on public._kl_2600_backup from public, anon, authenticated;
alter table public._kl_2600_backup enable row level security;  -- no policy: nobody but the owner reads it

do $$
declare
  fns text[] := array['_rks_receipt_blocker', 'rks_make_receipt', 'guard_rks_receipt', 'record_receipt', 'rks_tax_invoice_check',
                      'rks_tax_override', 'rks_tds_letter_paid_trg', 'create_tax_invoice', 'rks_receipts_report', 'rks_pay_gaps'];
  f text; v_oid oid; v_old text; v_new text; n int;
begin
  foreach f in array fns loop
    select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = f;
    if n <> 1 then raise exception '2600: expected one function %, found %', f, n; end if;
    select p.oid into v_oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = f;
    v_old := pg_get_functiondef(v_oid);
    insert into public._kl_2600_backup (fn, def) values (f, v_old) on conflict (fn) do nothing; -- a re-run keeps the first copy
    v_new := replace(replace(v_old, 'public._rks_tenant(', 'public._rks_pay_rules('), 'public.is_rks_tenant(', 'public._rks_pay_rules(');
    if f = '_rks_receipt_blocker' then
      v_new := replace(v_new, 'Receipts are made for RKS invoices only.', 'Receipts are made for RKS and Kinetic invoices only.');
    end if;
    if f = 'rks_make_receipt' then
      -- Kinetic's own receipt series: KLR2627001 (RKS stays RKSR2627001); the per-company sequence was already per tenant
      if position('''RKSR'' || v_fy' in v_new) = 0 then raise exception '2600: receipt number pattern not found in rks_make_receipt'; end if;
      v_new := replace(v_new, '''RKSR'' || v_fy', 'public._doc_prefix(inv.tenant_id) || ''R'' || v_fy');
    end if;
    if v_new = v_old then raise exception '2600: % did not change (its RKS test is not where 2600 expects it)', f; end if;
    execute v_new;
  end loop;
end $$;

-- Kinetic must be a Kinetic-rules company, or nothing above reaches it
do $$ begin
  if not exists (select 1 from public.tenants t where public.kl_tenant(t.id)) then raise exception '2600: no company has kinetic_rules on'; end if;
end $$;

commit;
