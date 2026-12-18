-- Read-only proof for 1350 (run from supabase/migrations with psql as the database owner). Everything is rolled back.
begin;
\i 1350_kl_dnd_tariff_history.sql

-- 1. A slab rate change on a Kinetic tariff is written to the history with the old and new value
update public.dnd_tariff_slabs s set rate_20 = s.rate_20 + 1
  from public.dnd_tariffs t
 where t.id = s.tariff_id and t.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and t.direction = 'Export'
   and t.equipment_class = 'standard' and s.from_day = 1;
select case when exists (select 1 from public.dnd_tariff_history h
                          where h.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and h.what like '20 ft rate, days 1 to 7'
                            and h.new_value::numeric = h.old_value::numeric + 1)
            then 'PROOF OK: slab rate change recorded with old and new value' else 'PROOF FAILED: no history row for the rate change' end as slab_check;

-- 2. A free days change is recorded too, and a no-op update records nothing
update public.dnd_tariffs set free_days = free_days + 1
 where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and direction = 'Import' and equipment_class = 'standard';
update public.dnd_tariffs set free_days = free_days
 where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and direction = 'Export' and equipment_class = 'special';
select case when (select count(*) from public.dnd_tariff_history where what = 'Free days') = 1
            then 'PROOF OK: one free days row, nothing for an unchanged save' else 'PROOF FAILED: free days rows = ' || (select count(*) from public.dnd_tariff_history where what = 'Free days') end as free_check;

-- 3. Rows written by the database itself say "System"
select case when not exists (select 1 from public.dnd_tariff_history where changed_by_name is null)
            then 'PROOF OK: every row names who changed it' else 'PROOF FAILED: a row has no name' end as who_check;

-- 4. Nobody but the trigger can write the history: no write policy, and authenticated has no write grant
select case when not has_table_privilege('authenticated', 'public.dnd_tariff_history', 'INSERT')
             and not has_table_privilege('authenticated', 'public.dnd_tariff_history', 'UPDATE')
             and not has_table_privilege('authenticated', 'public.dnd_tariff_history', 'DELETE')
            then 'PROOF OK: history is read-only for signed-in users' else 'PROOF FAILED: signed-in users can write the history' end as grant_check;

-- 5. RKS and Fedrex: no history row for another company
select case when not exists (select 1 from public.dnd_tariff_history where tenant_id <> '346b813c-572d-487a-ba55-e800f04753fd')
            then 'PROOF OK: only Kinetic rows' else 'PROOF FAILED: rows for another company' end as tenant_check;
rollback;
