-- Proof for 4500 (read-only). Every row should say true.
with spec as (select * from public._party_name_caps_spec()),
trg as (
  select count(*) as n from spec s
  where exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace ns on ns.oid = c.relnamespace
                where ns.nspname = 'public' and c.relname = s.tbl and t.tgname = 'a000_party_name_caps' and t.tgenabled = 'O')
),
first_trigger as (
  -- a000_party_name_caps is the first BEFORE row trigger on every covered table
  select bool_and(first = 'a000_party_name_caps') as ok from (
    select c.relname, min(t.tgname::text) as first
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and not t.tgisinternal and (t.tgtype & 2) = 2 and (t.tgtype & 1) = 1
      and c.relname in (select tbl from spec)
    group by c.relname) x
)
select 'every covered table has the capitals trigger' as what, (select n from trg) = (select count(*) from spec) as ok
union all select 'it runs before every other BEFORE trigger', (select ok from first_trigger)
union all select 'no party name left in small letters', public._party_names_left_lower() = 0
union all select 'old values kept for the undo', (select count(*) from public._caps_4500_before) > 0
union all select 'capitals test: plain name', public._caps_party_value('acme exports', false) = 'ACME EXPORTS'
union all select 'capitals test: address lines keep their case', public._caps_party_value(E'acme ltd\nPlot 4, Vashi', true) = E'ACME LTD\nPlot 4, Vashi'
union all select '4500 marked as run', exists (select 1 from public._functions_before where migration = 4500 and signature = '(done)');
