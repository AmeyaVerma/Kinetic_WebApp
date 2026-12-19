-- 0287 Q3: daily exchange-rate card gaps (Quick Changes spec 3.2, question 3).
-- Adds: yesterday's rate + change (trend), the 10:00 India cutoff (before 10:00 the card shows the last rate in grey, no red warning),
-- and a can_update flag so the card can offer "Update now". Same access gate as before; function body otherwise unchanged.
begin;
create or replace function public.home_fx_rate()
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); v_now timestamp := now() at time zone 'Asia/Kolkata'; v_today date := v_now::date; v_items jsonb; v_usd jsonb;
begin
  if auth.uid() is null or v_ten is null or not public.is_rks_tenant(v_ten) then return null; end if;
  if not public.acc_gate('home.fx_rate.view', public.has_sensitive('home_fx_rate')) then return null; end if;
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
    'can_update', public.acc_gate('home.fx_rate.use', public.has_sensitive('home_fx_rate')));
end $function$;
commit;
