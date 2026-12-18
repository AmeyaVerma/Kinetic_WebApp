-- 1300 (17 Dec): Kinetic Line gets its own copy of the ISO container type list that RKS uses (audit K-F14, K-F53). Kinetic only.
-- Data file (master rows). NOT APPLIED. Runs only on Ameya's yes.
--
-- Why: Ameya, 17 Dec, audit row 009: "Kinetic uses only RKS's ISO box list (20GP, 40HC...); old names come out".
-- Read on live 17 Dec: Kinetic has 18 types under its old names ("20 ft dry", "40 ft HC", ...); RKS has 19 ISO codes.
--
-- Adds these 19 rows under Kinetic, each copied from RKS's own row (name, ISO code, size, category, high cube, TEU).
-- The old Kinetic name with the same ISO code is kept on the new row as an alias (for history; pickers do not search aliases).
--   20BU    22B0  (new for Kinetic)          40FR    42P1  (was "40 ft FR")
--   20FR    22P1  (was "20 ft FR")           40GP    42G1  (was "40 ft dry")
--   20GP    22G1  (was "20 ft dry")          40HC    45G1  (was "40 ft HC")
--   20HC    25G1  (was "20 ft HC")           40HC OT 45U1  (was "40 ft HC OT")
--   20OT    22U1  (was "20 ft OT")           40OT    42U1  (was "40 ft OT")
--   20PL    22P0  (new for Kinetic)          40PL    42P0  (new for Kinetic)
--   20RF    22R1  (was "20 ft reefer")       40RF    42R1  (was "40 ft reefer")
--   20TK    22T0  (was "20 ft tank")         40RH    45R1  (was "40 ft HC reefer")
--   20VH    22V0  (was "20 ft ventilated")   40TK    42T0  (was "40 ft tank")
--   45HC    L5G1  (was "45 ft HC"; RKS's row says 2.00 TEU, Kinetic's old row 2.25: RKS's value is copied)
-- No ISO twin (left alone, "needs Ameya"): "40 ft ER" (no ISO code, Dry), "40 ft ISO" (no ISO code, Tank).
--
-- Nothing else changes: no booking, box or fleet row; RKS's rows are only read. Re-runnable: a name Kinetic already has is skipped.
-- Order: 1300, then 1301 (moves Kinetic rows to these names), then 1302 (old names inactive).
-- Undo: 1300_undo.sql removes exactly the rows this file added (ids kept in public._fix_1300).
begin;

create table if not exists public._fix_1300 (row_id uuid primary key, name text not null);
alter table public._fix_1300 enable row level security; -- no policies: only the database owner reads it

do $$
declare
  v_kl  uuid := '346b813c-572d-487a-ba55-e800f04753fd';
  v_rks uuid := (select id from public.tenants where name = 'RKS Global Logistics');
  v_n int;
begin
  if not exists (select 1 from public.tenants where id = v_kl and name = 'Kinetic Line') then raise exception 'Kinetic Line tenant not found'; end if;
  if v_rks is null then raise exception 'RKS tenant not found'; end if;
  select count(*) into v_n from public.container_types where tenant_id = v_rks and active and pending_by is null
   and name in ('20BU','20FR','20GP','20HC','20OT','20PL','20RF','20TK','20VH','40FR','40GP','40HC','40HC OT','40OT','40PL','40RF','40RH','40TK','45HC');
  if v_n <> 19 then raise exception 'RKS has % of the 19 ISO container types (expected 19); check RKS''s list first', v_n; end if;
  perform set_config('app.master_change_apply', '1', true);

  with added as (
    insert into public.container_types (tenant_id, name, iso_code, size_ft, category, high_cube, teu, aliases, active)
    select v_kl, r.name, r.iso_code, r.size_ft, r.category, r.high_cube, r.teu,
           coalesce((select array_agg(o.name order by o.name) from public.container_types o
                      where o.tenant_id = v_kl and o.iso_code = r.iso_code and o.name <> r.name), '{}'::text[]),
           true
      from public.container_types r
     where r.tenant_id = v_rks and r.active and r.pending_by is null
       and r.name in ('20BU','20FR','20GP','20HC','20OT','20PL','20RF','20TK','20VH','40FR','40GP','40HC','40HC OT','40OT','40PL','40RF','40RH','40TK','45HC')
       and not exists (select 1 from public.container_types k where k.tenant_id = v_kl and k.name = r.name)
    returning id, name)
  insert into public._fix_1300 (row_id, name) select id, name from added on conflict do nothing;
end $$;

commit;
