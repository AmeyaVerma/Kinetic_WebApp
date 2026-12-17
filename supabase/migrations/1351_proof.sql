-- Read-only proof for 1351 (run from supabase/migrations with psql as the database owner). Everything is rolled back.
begin;
-- rates before, to show they are untouched
create temp table rates_before on commit drop as
select s.id, s.rate_20, s.rate_40 from public.dnd_tariff_slabs s join public.dnd_tariffs t on t.id = s.tariff_id
 where t.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd';
create temp table others_before on commit drop as
select id, free_days from public.dnd_tariffs where tenant_id <> '346b813c-572d-487a-ba55-e800f04753fd';

\i 1351_kl_dnd_free_days_defaults.sql

-- 1. Export tariffs have 5 free days, import tariffs 14
select case when not exists (select 1 from public.dnd_tariffs where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'
                               and free_days <> case direction when 'Export' then 5 else 14 end)
            then 'PROOF OK: export 5, import 14 free days' else 'PROOF FAILED: a tariff has other free days' end as free_days_check;

-- 2. Import slabs now count from the end of the free days
select case when (select value #>> '{}' from public.kl_settings where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and key = 'import_slabs_from') = 'customer_free_days'
            then 'PROOF OK: import slabs start when the free days end' else 'PROOF FAILED: setting not changed' end as slab_rule_check;

-- 3. No slab rate changed
select case when not exists (select 1 from rates_before b join public.dnd_tariff_slabs s on s.id = b.id
                               where s.rate_20 <> b.rate_20 or s.rate_40 <> b.rate_40)
            then 'PROOF OK: rates untouched' else 'PROOF FAILED: a rate changed' end as rates_check;

-- 4. No other company's tariff changed
select case when not exists (select 1 from others_before b join public.dnd_tariffs t on t.id = b.id where t.free_days <> b.free_days)
            then 'PROOF OK: only Kinetic tariffs changed' else 'PROOF FAILED: another company changed' end as tenant_check;
rollback;
