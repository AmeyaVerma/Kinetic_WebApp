-- 1263 (KR1, 16 Dec): Kinetic gets its own copy of three RKS lists, ONCE (Ameya: "Copy RKS as a start").
-- APPLY BEFORE 1260 (PM order). Found 16 Dec: lifecycle steps were ALWAYS own-company only, so until now Kinetic had no
--   lifecycle steps at all (Kinetic bookings showed an empty lifecycle). After this Kinetic has the same 154 active steps as RKS.
--   lifecycle_steps : all 233 RKS steps copied as Kinetic rows (new ids, tenant = Kinetic). Same direction, mode, seq, name, code,
--                     kind, owner, document slots, container field, active/closing/optional/invoicing flags.
--   fx_rates        : the 4 RKS rates copied as Kinetic rows (same date, currency, rate, source, entered by).
--                     LINK LEFT EMPTY: the 3 proof PDFs live in RKS's own file folder, which Kinetic cannot open after 1260,
--                     so proof_path / proof_name are left empty on the Kinetic copy (listed in the proof). Nothing else links out.
--   rate_cards      : RKS has 0 rate cards (no company has any), so nothing is copied.
-- Lifecycle steps and FX rates hold no links to ports, lines or other masters, so nothing else needed re-pointing.
-- Kinetic booking ticks that point at an RKS step are re-pointed to the Kinetic copy (same direction, mode, code; else seq + name).
-- On 16 Dec there are none (all 173 ticks are on RKS bookings); the step is kept so the file is right whenever it runs.
-- RKS rows are only read, never changed. Runs once: does nothing if Kinetic already has lifecycle steps.
-- Undo: public._copy_1263 (closed to logins) records every row made here; 1263_undo.sql removes exactly those.

do $m$
declare
  v_k uuid := '346b813c-572d-487a-ba55-e800f04753fd';  -- Kinetic Line
  v_r uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';  -- RKS Global Logistics
  v_n int;
begin
  if (select name from public.tenants where id = v_k) not ilike 'kinetic%' or not public.is_rks_tenant(v_r) then
    raise exception '1263: company ids do not match Kinetic / RKS.';
  end if;
  -- runs as the database, not as a login (the FX guard asks a login for a proof file; these are copies of RKS rates)
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  if exists (select 1 from public.lifecycle_steps where tenant_id = v_k) then
    raise notice '1263: Kinetic already has lifecycle steps; nothing copied.';
    return;
  end if;

  create table if not exists public._copy_1263 (tbl text not null, new_id uuid not null, src_id uuid not null);
  revoke all on public._copy_1263 from anon, authenticated;

  -- lifecycle steps
  create temp table _map_1263 on commit drop as
  select s.id as src_id, gen_random_uuid() as new_id from public.lifecycle_steps s where s.tenant_id = v_r;
  insert into public.lifecycle_steps (id, tenant_id, direction, seq, name, active, is_closing, mode, owner_role, code, num, kind, optional, doc_slots, invoicing, container_field)
  select m.new_id, v_k, s.direction, s.seq, s.name, s.active, s.is_closing, s.mode, s.owner_role, s.code, s.num, s.kind, s.optional, s.doc_slots, s.invoicing, s.container_field
    from public.lifecycle_steps s join _map_1263 m on m.src_id = s.id;
  insert into public._copy_1263 select 'lifecycle_steps', new_id, src_id from _map_1263;

  -- Kinetic ticks on an RKS step -> the Kinetic copy
  update public.ff_lifecycle_ticks t set step_id = m.new_id
    from _map_1263 m
   where t.step_id = m.src_id and t.tenant_id = v_k;
  get diagnostics v_n = row_count;
  if v_n > 0 then raise notice '1263: % Kinetic ticks re-pointed to Kinetic steps.', v_n; end if;

  -- FX rates (proof file link left empty: it is in RKS's folder)
  with ins as (
    insert into public.fx_rates (tenant_id, rate_date, currency, rate_inr, entered_by, entered_by_user, source)
    select v_k, f.rate_date, f.currency, f.rate_inr, f.entered_by,
           case when exists (select 1 from public.memberships mm where mm.user_id = f.entered_by_user and mm.tenant_id = v_k) then f.entered_by_user end,
           f.source
      from public.fx_rates f where f.tenant_id = v_r
    on conflict (tenant_id, rate_date, currency) do nothing
    returning id, rate_date, currency)
  insert into public._copy_1263
  select 'fx_rates', i.id, f.id from ins i join public.fx_rates f on f.tenant_id = v_r and f.rate_date = i.rate_date and f.currency = i.currency;

  -- rate cards: copied only if RKS has any (none on 16 Dec)
  with src as (select r.*, gen_random_uuid() as new_id from public.rate_cards r where r.tenant_id = v_r),
       ins as (
    insert into public.rate_cards (id, tenant_id, side, vendor_name, mode, origin, destination, equipment, charge_code, rate, currency, valid_from, valid_to, active)
    select new_id, v_k, side, vendor_name, mode, origin, destination, equipment, charge_code, rate, currency, valid_from, valid_to, active from src
    returning id)
  insert into public._copy_1263 select 'rate_cards', s.new_id, s.id from src s where s.new_id in (select id from ins);
end $m$;
