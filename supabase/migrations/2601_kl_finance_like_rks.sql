-- 2601 (Siddharth, 21 Dec: "finance same as RKS"): Kinetic's Finance pages read the same staff lists as RKS.
-- NOT RUN. Needs 2600 first (it uses 2600's _rks_pay_rules). Run only on Siddharth's yes, before the branch's Finance pages go live.
-- What changes: fin_staff_ar, fin_staff_ap, fin_staff_receipts (Receivables, Payables, Receipts), fin_zoho_late (invoices not in Zoho
-- yet, on Home and Invoicing) and zoho_bank_lines_staff (Bank) answer for Kinetic as for RKS ("This Finance list is for RKS" goes).
-- Kinetic's Bank list stays empty until its Zoho Books is connected. RKS and Fedrex are unchanged.

begin;
do $$ begin
  if to_regprocedure('public._rks_pay_rules(uuid)') is null then raise exception '2601: run 2600 first'; end if;
end $$;
create table if not exists public._kl_2601_backup (fn text primary key, def text not null, saved_at timestamptz not null default now());
revoke all on public._kl_2601_backup from public, anon, authenticated;
alter table public._kl_2601_backup enable row level security;  -- no policy: nobody but the owner reads it
do $$
declare
  fns text[] := array['fin_staff_ar', 'fin_staff_ap', 'fin_staff_receipts', 'fin_zoho_late', 'zoho_bank_lines_staff'];
  f text; v_oid oid; v_old text; v_new text; n int;
begin
  foreach f in array fns loop
    select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = f;
    if n <> 1 then raise exception '2601: expected one function %, found %', f, n; end if;
    select p.oid into v_oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = f;
    v_old := pg_get_functiondef(v_oid);
    insert into public._kl_2601_backup (fn, def) values (f, v_old) on conflict (fn) do nothing;
    v_new := replace(replace(v_old, 'not public.is_rks_tenant(v_t)', 'not public._rks_pay_rules(v_t)'),
                     'This Finance list is for RKS.', 'This Finance list is for RKS and Kinetic.');
    if v_new = v_old then raise exception '2601: % did not change', f; end if;
    execute v_new;
  end loop;
end $$;
commit;
