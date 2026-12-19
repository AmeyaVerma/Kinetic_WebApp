-- 2177 (Ameya 20 Dec 2026, "yes" to "Should VEER A and VERA A be merged into one ship?"): VEER A was a typo for VERA A (MSC, IMO 9372585).
-- Keeps VERA A (the approved entry). VEER A's voyage EQ650R (Riachos to Nhava Sheva) and its booking RKSF2627000024 move to VERA A; the
-- booking keeps its voyage and dates. VEER A stays as a merged record (merged_into = VERA A), the same way merge_vessels does it, and the
-- merge is logged in vessel_merge_audit. Old values are kept in rks_2177_backup for 2177_undo.sql.
do $$
declare
  v_keep constant uuid := 'c1a428e2-6f8e-4b87-95e1-0b6523c02382'; -- VERA A
  v_drop constant uuid := '1820de19-0309-4396-b927-95fb7355d729'; -- VEER A
  r record; n int; moved jsonb := '{}'::jsonb; d public.vessels%rowtype;
begin
  select * into d from public.vessels where id = v_drop;
  if d.id is null or d.merged_into is not null then raise notice '2177: VEER A already merged or missing, nothing to do'; return; end if;
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  perform set_config('app.master_change_apply', '1', true);
  create table if not exists public.rks_2177_backup (kind text, id uuid, row_data jsonb, saved_at timestamptz default now());
  alter table public.rks_2177_backup enable row level security;
  insert into public.rks_2177_backup (kind, id, row_data) select 'vessel', id, to_jsonb(v) from public.vessels v where id = v_drop;
  insert into public.rks_2177_backup (kind, id, row_data) select 'voyage', id, to_jsonb(x) from public.vessel_voyages x where vessel_id = v_drop;
  insert into public.rks_2177_backup (kind, id, row_data)
    select 'booking', id, jsonb_build_object('vessel_id', vessel_id, 'vessel_name', vessel_name) from public.ff_shipments where vessel_id = v_drop;
  -- every table that points at a vessel, as merge_vessels does
  for r in select c.conrelid::regclass as tbl, a.attname as col from pg_constraint c
             join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
            where c.contype = 'f' and c.confrelid = 'public.vessels'::regclass and c.conrelid <> 'public.vessels'::regclass and c.conrelid <> 'public.vessel_merge_audit'::regclass loop
    execute format('update %s set %I = $1 where %I = $2', r.tbl, r.col, r.col) using v_keep, v_drop;
    get diagnostics n = row_count;
    if n > 0 then moved := moved || jsonb_build_object(r.tbl::text || '.' || r.col, n); end if;
  end loop;
  -- a booking whose vessel column has no foreign key still follows
  update public.ff_shipments set vessel_id = v_keep where vessel_id = v_drop;
  update public.vessels set merged_into = v_keep, pending_by = null where id = v_drop;
  insert into public.vessel_merge_audit (tenant_id, survivor_id, merged_id, merged_name, merged_imo, merged_code, merged_legacy_id, moved, reason)
  values (d.tenant_id, v_keep, v_drop, d.name, d.imo_code, d.code, d.legacy_id, moved, 'Typo of VERA A (Ameya 20 Dec 2026, SQL 2177)');
  perform set_config('app.key_change', '', true);
  perform set_config('app.lifecycle_apply', '', true);
  perform set_config('app.master_change_apply', '', true);
end $$;
