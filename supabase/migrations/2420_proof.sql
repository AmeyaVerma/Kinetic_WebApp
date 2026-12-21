-- Proof for 2420 (read only, run after applying). Each line should say ok.
select case when count(*) = 2 then 'ok' else 'FAIL' end || ': Filed on Odex on RKS Sea FCL and Sea LCL imports, required, phase 4, seq 412' as check_1
  from public.lifecycle_steps
 where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and code = 'imp_odex_filing' and direction = 'Import'
   and mode in ('Sea FCL', 'Sea LCL') and not optional and active and seq = 412 and phase = 4 and kind = 'tick' and name = 'Filed on Odex';
select case when count(*) = 0 then 'ok' else 'FAIL' end || ': no other company got the step' as check_2
  from public.lifecycle_steps where code = 'imp_odex_filing' and tenant_id <> '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid;
select case when count(*) = 2 then 'ok' else 'FAIL' end || ': DO request raised (imp_odex) is untouched' as check_3
  from public.lifecycle_steps
 where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and code = 'imp_odex' and direction = 'Import'
   and mode in ('Sea FCL', 'Sea LCL') and active and seq = 515 and phase = 5;
-- open RKS sea imports re-counted: before 2420 the most any of them counted was 26 required steps (24 to 26 by FPOD and similar rules)
select case when max(s.lc_total) = 27 then 'ok' else 'FAIL' end || ': open RKS sea imports count the new step (most is now 27, was 26)' as check_4
  from public.ff_shipments s
 where s.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and s.booking_type = 'Import' and coalesce(s.mode, '') like 'Sea%'
   and s.deleted_at is null and s.closed_at is null and not coalesce(s.lc_closed, false);
