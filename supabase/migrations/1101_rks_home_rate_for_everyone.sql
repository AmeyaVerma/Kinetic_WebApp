-- RKS final decisions, Part A (Home). File only: Ameya applies it. Safe to run twice.
-- "When today's USD rate is missing, the USD rate tile shows an Enter rate button. Everyone can use it, not just Admin."
-- So at RKS every staff member (Admin or Staff, never a customer or agent login) can read the rates, see the Home rate tile, enter or
-- replace a rate with its proof, and upload the proof file. Kinetic and Fedrex keep their rules exactly as before (0635, 0276).

-- 1. writing a rate
drop policy if exists "finance writes fx rates" on public.fx_rates;
create policy "finance writes fx rates" on public.fx_rates for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (
    (select public.auth_role()) = 'admin'
    or (public.is_rks_tenant(tenant_id) and (select public.is_staff_writer()))
    or public.acc_gate('home.fx_rate.use', (select public.auth_role()) in ('admin', 'finance') or ((select public.auth_role()) = 'ops' and not public.is_rks_tenant(tenant_id)))))
  with check (tenant_id = (select public.auth_tenant_id()) and (
    (select public.auth_role()) = 'admin'
    or (public.is_rks_tenant(tenant_id) and (select public.is_staff_writer()))
    or public.acc_gate('home.fx_rate.use', (select public.auth_role()) in ('admin', 'finance') or ((select public.auth_role()) = 'ops' and not public.is_rks_tenant(tenant_id)))));

-- 2. reading rates and their changes
drop policy if exists "staff read fx rates" on public.fx_rates;
create policy "staff read fx rates" on public.fx_rates for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()));
drop policy if exists "staff read fx rate changes" on public.fx_rate_changes;
create policy "staff read fx rate changes" on public.fx_rate_changes for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()));

-- 3. the proof files (folder <tenant>/fx/ in ff-doc-files): read and upload for every RKS staff member
drop policy if exists "fx proof files read" on storage.objects;
create policy "fx proof files read" on storage.objects as restrictive for select
  using (bucket_id <> 'ff-doc-files' or (storage.foldername(name))[2] is distinct from 'fx' or (select public.is_staff()));
drop policy if exists "fx proof files insert rks staff" on storage.objects;
create policy "fx proof files insert rks staff" on storage.objects for insert to authenticated
  with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[2] = 'fx'
              and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text
              and public.is_rks_tenant((select public.auth_tenant_id())) and (select public.is_staff_writer()));

-- 4. the Home tile answers every RKS staff member (the sensitive tick is no longer needed)
-- Merge note (15 Dec): built from live's home_fx_rate (Kinetic freight keeps it through ff_rules_tenant, plus prev_rate, after_cutoff and
-- can_update that the screens read). Only change: at RKS every staff member sees the tile and can enter the rate.
create or replace function public.home_fx_rate() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); v_now timestamp := now() at time zone 'Asia/Kolkata'; v_today date := v_now::date; v_items jsonb; v_usd jsonb;
        v_rks boolean;
begin
  if auth.uid() is null or v_ten is null or not public.ff_rules_tenant(v_ten) then return null; end if;
  v_rks := public.is_rks_tenant(v_ten);
  if v_rks then
    if not public.is_staff() then return null; end if;
  elsif not public.acc_gate('home.fx_rate.view', (public.auth_role() = 'admin')) then return null; end if;
  select coalesce(jsonb_agg(x.j order by (x.j->>'currency') <> 'USD', x.j->>'currency'), '[]'::jsonb) into v_items from (
    select jsonb_build_object(
      'currency', c.currency,
      'rate', t.rate_inr, 'rate_date', t.rate_date,
      'updated', t.rate_date = v_today and coalesce(trim(t.proof_path), '') <> '',
      'has_proof', coalesce(trim(t.proof_path), '') <> '',
      'proof_path', t.proof_path, 'proof_name', t.proof_name,
      'entered_by', coalesce(t.proof_uploaded_by, t.entered_by), 'entered_at', coalesce(t.proof_uploaded_at, t.created_at),
      'today_missing', not exists (select 1 from public.fx_rates z where z.tenant_id = v_ten and z.currency = c.currency and z.rate_date = v_today),
      'prev_rate', p.rate_inr, 'prev_date', p.rate_date
    ) j
    from (select distinct currency from public.fx_rates where tenant_id = v_ten) c
    cross join lateral (select * from public.fx_rates f where f.tenant_id = v_ten and f.currency = c.currency and f.rate_date <= v_today order by f.rate_date desc limit 1) t
    left join lateral (select g.rate_inr, g.rate_date from public.fx_rates g where g.tenant_id = v_ten and g.currency = c.currency and g.rate_date < t.rate_date order by g.rate_date desc limit 1) p on true
  ) x;
  select e into v_usd from jsonb_array_elements(v_items) e where e->>'currency' = 'USD' limit 1;
  return jsonb_build_object('today', v_today, 'usd_updated', coalesce((v_usd->>'updated')::boolean, false), 'items', v_items,
    'after_cutoff', extract(hour from v_now) >= 10,
    'can_update', case when v_rks then public.is_staff_writer() else public.acc_gate('home.fx_rate.use', (public.auth_role() = 'admin')) end);
end $function$;
revoke all on function public.home_fx_rate() from public, anon;
grant execute on function public.home_fx_rate() to authenticated, service_role;
