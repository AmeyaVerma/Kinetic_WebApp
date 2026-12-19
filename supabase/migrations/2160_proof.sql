-- Proof for 2160 (read only, run after applying). Each line should say ok.
select case when count(*) = 1 then 'ok' else 'FAIL' end || ': DO payment trigger on ff_lifecycle_ticks' as check_1
  from pg_trigger where tgrelid = 'public.ff_lifecycle_ticks'::regclass and tgname = 'aa_do_payment_guard';
select case when not has_function_privilege('anon', 'public.rks_do_release_block(uuid)', 'execute') then 'ok' else 'FAIL' end || ': anon cannot run rks_do_release_block' as check_2;
select case when not has_function_privilege('authenticated', 'public._rks_do_block_reason(uuid)', 'execute') then 'ok' else 'FAIL' end || ': the inner check is not callable by logins' as check_3;
-- an RKS import with no invoices is refused; a Kinetic booking is never checked
select case when public._rks_do_block_reason(f.id) = 'No invoice is raised on this booking yet.' then 'ok' else 'FAIL' end || ': RKS booking with no invoice is refused' as check_4
  from public.ff_shipments f where f.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
   and not exists (select 1 from public.invoices i where i.ff_shipment_id = f.id and i.type = 'AR' and i.deleted_at is null) limit 1;
select case when public._rks_do_block_reason(f.id) = '' then 'ok' else 'FAIL' end || ': non-RKS booking is never checked' as check_5
  from public.ff_shipments f where not public._rks_tenant(f.tenant_id) limit 1;
