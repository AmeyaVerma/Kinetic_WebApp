-- Read-only checks after 1980. Each row should say ok = true.
select 'links table, empty, RLS on' as check, (select relrowsecurity from pg_class where oid = 'public.bank_txn_links'::regclass)
       and (select count(*) = 0 from public.bank_txn_links) as ok
union all select 'doors exist', count(*) = 9 from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
  where p.proname in ('bank_match_can', 'bank_match_state', 'bank_lines_for_invoice', 'bank_record_receipt', 'bank_link_booking', 'bank_unlink',
                      'bank_invoice_search', 'bank_booking_search', 'bank_links_for_booking')
union all select 'helpers not callable by signed-in users', not has_function_privilege('authenticated', 'public._bank_suggest(uuid, text[], uuid, int, int)', 'execute')
  and not has_function_privilege('authenticated', 'public._bank_take(text, numeric)', 'execute')
union all select 'triggers on payments', count(*) = 2 from pg_trigger where tgrelid = 'public.invoice_receipts'::regclass and tgname like 'bank_receipt_follow%'
union all select 'suggestions run for RKS', (select count(*) >= 0 from public._bank_suggest('1aca8f16-a17c-4a99-96a9-a67302d0a430', null, null, 120, 45))
union all select 'gate unchanged for invoices with no bank match',
  not exists (select 1 from public.invoices i where i.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and i.type = 'AR' and i.deleted_at is null
              and 'Payment advice pending' <> all (public._rks_pay_missing(i.id))
              and exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null and r.amount > 0 and coalesce(trim(r.proof_path), '') = ''));
