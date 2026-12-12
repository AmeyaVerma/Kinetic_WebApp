-- 0802 (M6 items 40, 152: "store ETD where it's missing") THE CHANGE. Run 0801 (the dry-run list) first and look at it.
-- WRITTEN AND PROVED (0802_proof.sql), NOT APPLIED to live. Needs 0800 (rks_ist_date).
--
-- 1. Fills, on live RKS bookings that are not test, not deleted and not period-locked (closed and not unlocked):
--      pol_etd <- the "ETD / vessel confirmed" step date, else the voyage's POL ETD   (where pol_etd is empty)
--      pod_eta <- the voyage's POD ETA                                                (where pod_eta is empty)
--      etd     <- pol_etd                                                             (where etd is empty)
--      eta     <- pod_eta                                                           (where eta is empty)
--    Nothing that already has a value is changed. Closed bookings are left alone (0801 lists them).
-- 2. Keeps them in step from now on: trigger zz_m6_keep_etd_eta copies POL ETD into etd and POD ETA into eta when etd/eta are
--    empty, or when they still held the previous POL ETD / POD ETA (so a hand-typed older etd is not overwritten).
--    It runs last among the BEFORE triggers (zz_), so the edit guards (aa_) see only what the user changed.
-- Rollback: drop trigger zz_m6_keep_etd_eta on public.ff_shipments; drop function public.ff_m6_keep_etd_eta();
--           the filled values can be cleared from the 0801 list (they were all empty before).

create or replace function public.ff_m6_keep_etd_eta() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.pol_etd is not null and (new.etd is null
       or (tg_op = 'UPDATE' and new.pol_etd is distinct from old.pol_etd and old.etd is not distinct from old.pol_etd)) then
    new.etd := new.pol_etd;
  end if;
  if new.pod_eta is not null and (new.eta is null
       or (tg_op = 'UPDATE' and new.pod_eta is distinct from old.pod_eta and old.eta is not distinct from old.pod_eta)) then
    new.eta := new.pod_eta;
  end if;
  return new;
end $$;

drop trigger if exists zz_m6_keep_etd_eta on public.ff_shipments;
create trigger zz_m6_keep_etd_eta before insert or update on public.ff_shipments
  for each row execute function public.ff_m6_keep_etd_eta();

-- the fill (one statement; the trigger above also sets etd/eta from the filled pol_etd/pod_eta)
with src as (
  select s.id,
         (select d.step_date from public.ff_step_dates d where d.ff_shipment_id = s.id and d.step_code = 'exp_etd_vessel') as step_etd,
         v.pol_etd as voy_etd, v.pod_eta as voy_eta
    from public.ff_shipments s
    left join public.vessel_voyages v on v.id = s.voyage_id
   where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false)
     and not (coalesce(s.lc_closed, false) and s.period_unlocked_at is null)
     and (s.etd is null or s.eta is null or s.pol_etd is null or s.pod_eta is null)
)
update public.ff_shipments s
   set pol_etd = coalesce(s.pol_etd, src.step_etd, src.voy_etd),
       pod_eta = coalesce(s.pod_eta, src.voy_eta),
       etd     = coalesce(s.etd, s.pol_etd, src.step_etd, src.voy_etd),
       eta     = coalesce(s.eta, s.pod_eta, src.voy_eta)
  from src
 where src.id = s.id
   and (s.pol_etd is null and coalesce(src.step_etd, src.voy_etd) is not null
     or s.pod_eta is null and src.voy_eta is not null
     or s.etd is null and coalesce(s.pol_etd::date, src.step_etd, src.voy_etd) is not null
     or s.eta is null and coalesce(s.pod_eta::date, src.voy_eta) is not null);
