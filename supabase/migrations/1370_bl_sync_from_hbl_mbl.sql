-- 1370 (18 Dec 2026, Siddharth): "when the MBL and HBL is uploaded, check both … then if/once there are no discrepancies, please pull the
-- data and fill in the booking details like container infos and other things, cargo details etc".
-- A. bl_sync_log: every fill of a booking from its HBL and MBL, with the booking's values before and after (the proof, and the undo).
-- B. bl_sync_apply(): fills only EMPTY booking fields, only from the list below, and logs before/after. Each field is written on its own,
--    so one field a booking guard refuses (a BL number already on another booking, a closed booking) does not stop the others; the
--    refusals are returned and logged.
-- C. save_bl_check_quiet(): the same check as save_bl_check, without the mail and bell to Admin and Documentation (for "Check and sync all").
-- D. The MBL consignee rule (RKS Global Logistics on import MBLs) is switched on, as he asked.
-- Undo: 1370_undo.sql.

create table if not exists public.bl_sync_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  booking_ref text,
  source text not null default 'auto',           -- auto (both BLs read and clean), manual (Fill anyway after a person checked), backfill
  hbl_check_id uuid, mbl_check_id uuid,
  before jsonb not null default '{}'::jsonb,       -- the booking's values of the fields written, before
  after jsonb not null default '{}'::jsonb,        -- the same fields after
  refused jsonb not null default '{}'::jsonb,      -- field -> the booking guard's message
  containers_before jsonb, containers_after jsonb, -- Container info rows before and after (number, type, seal, packages, weights)
  issues jsonb,                                    -- what was left unconfirmed when a person pressed Fill anyway
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists bl_sync_log_ship_idx on public.bl_sync_log (ff_shipment_id, created_at desc);
alter table public.bl_sync_log enable row level security;
drop policy if exists "bl sync log read" on public.bl_sync_log;
create policy "bl sync log read" on public.bl_sync_log for select to authenticated using (tenant_id = (select public.auth_tenant_id()));
drop policy if exists "bl sync log containers after" on public.bl_sync_log;
create policy "bl sync log containers after" on public.bl_sync_log for update to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and created_by = auth.uid()) with check (tenant_id = (select public.auth_tenant_id()) and created_by = auth.uid());
revoke all on public.bl_sync_log from anon, authenticated;
grant select, update (containers_after) on public.bl_sync_log to authenticated;

create or replace function public.bl_sync_apply(p_ff uuid, p_patch jsonb, p_source text default 'auto', p_hbl_check uuid default null, p_mbl_check uuid default null,
  p_containers_before jsonb default null, p_issues jsonb default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  s public.ff_shipments%rowtype; k text; v text; cur text; v_before jsonb := '{}'::jsonb; v_after jsonb := '{}'::jsonb; v_refused jsonb := '{}'::jsonb;
  v_id uuid; v_me text; v_row jsonb;
  allowed text[] := array['hbl_no','mbl_no','hbl_date','mbl_date','vessel_name','voyage_no','port_of_loading','destination','fpod','packages','package_type',
                          'gross_weight_kg','net_weight_kg','commodity','hs_code','hbl_freight_terms','mbl_freight_terms','number_of_containers'];
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.ff_rules_tenant(s.tenant_id) or not public.can('rb.documents.check_bl.use') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(p_source, 'auto') not in ('auto', 'manual', 'backfill') then raise exception 'Unknown source.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  v_row := to_jsonb(s);
  for k, v in select key, value #>> '{}' from jsonb_each(coalesce(p_patch, '{}'::jsonb)) loop
    if not (k = any (allowed)) or nullif(trim(coalesce(v, '')), '') is null then continue; end if;
    cur := v_row ->> k;
    if nullif(trim(coalesce(cur, '')), '') is not null then continue; end if;   -- never overwrite what is on the booking
    begin
      execute format('update public.ff_shipments set %I = $1::%s where id = $2 and nullif(trim(coalesce(%I::text, %L)), %L) is null', k,
        case when k in ('hbl_date', 'mbl_date') then 'date' when k = 'net_weight_kg' then 'numeric' else 'text' end, k, '', '') using trim(v), p_ff;
      v_before := v_before || jsonb_build_object(k, cur);
      v_after := v_after || jsonb_build_object(k, trim(v));
    exception when others then
      v_refused := v_refused || jsonb_build_object(k, sqlerrm);
    end;
  end loop;
  insert into public.bl_sync_log (tenant_id, ff_shipment_id, booking_ref, source, hbl_check_id, mbl_check_id, before, after, refused, containers_before, issues, created_by_name)
  values (s.tenant_id, s.id, s.ref, coalesce(p_source, 'auto'), p_hbl_check, p_mbl_check, v_before, v_after, v_refused, p_containers_before, p_issues, v_me)
  returning id into v_id;
  return jsonb_build_object('log_id', v_id, 'written', v_after, 'refused', v_refused);
end $$;
revoke all on function public.bl_sync_apply(uuid, jsonb, text, uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.bl_sync_apply(uuid, jsonb, text, uuid, uuid, jsonb, jsonb) to authenticated;

-- C. quiet check: save_bl_check skips its mail and bell when app.bl_quiet is set for the call
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure);
  if position('app.bl_quiet' in d) > 0 then raise notice '1370: save_bl_check already quiet-aware'; return; end if;
  n := replace(d, $a$  if v_status = 'mismatch' then$a$, $a$  if v_status = 'mismatch' and coalesce(current_setting('app.bl_quiet', true), '') <> '1' then$a$);
  if n = d then raise exception '1370: save_bl_check text did not match, nothing changed'; end if;
  execute n;
end $$;
create or replace function public.save_bl_check_quiet(p_file uuid, p_read jsonb, p_method text default 'text')
returns jsonb language plpgsql security invoker set search_path to 'public' as $$
begin
  perform set_config('app.bl_quiet', '1', true);
  return public.save_bl_check(p_file, p_read, p_method);
end $$;
revoke all on function public.save_bl_check_quiet(uuid, jsonb, text) from public, anon;
grant execute on function public.save_bl_check_quiet(uuid, jsonb, text) to authenticated;

-- D. his words: "MBL CONSIGNEE AND HBL DELIVERY AGENT SHOULD BE RKS GLOBAL LOGISTICS PRIVATE LIMITED"
update public.bl_check_rules set active = true
 where kind = 'party_contains' and applies_to = 'MBL' and field = 'consignee' and value = 'RKS GLOBAL' and public.is_rks_tenant(tenant_id) and not active;
