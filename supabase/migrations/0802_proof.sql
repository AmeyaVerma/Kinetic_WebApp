-- Rolled-back proof for 0802. Run from supabase/migrations with psql as the owner. Ends in ROLLBACK: nothing stays.
begin;
create temp table p0802_before as
  select id, etd, eta, pol_etd, pod_eta, (coalesce(lc_closed, false) and period_unlocked_at is null) as locked
    from public.ff_shipments where public.is_rks_tenant(tenant_id) and deleted_at is null and not coalesce(is_test, false);
select 'before' as phase, count(*) filter (where etd is null) as no_etd, count(*) filter (where eta is null) as no_eta,
       count(*) filter (where pol_etd is null) as no_pol_etd, count(*) filter (where pod_eta is null) as no_pod_eta from p0802_before;

\i 0802_etd_eta_fill.sql

select 'after' as phase, count(*) filter (where s.etd is null) as no_etd, count(*) filter (where s.eta is null) as no_eta,
       count(*) filter (where s.pol_etd is null) as no_pol_etd, count(*) filter (where s.pod_eta is null) as no_pod_eta
  from public.ff_shipments s join p0802_before b on b.id = s.id;

do $$
declare bad bigint; tid uuid; old_etd timestamptz;
begin
  -- nothing that had a value changed
  select count(*) into bad from public.ff_shipments s join p0802_before b on b.id = s.id
   where (b.etd is not null and s.etd is distinct from b.etd) or (b.eta is not null and s.eta is distinct from b.eta)
      or (b.pol_etd is not null and s.pol_etd is distinct from b.pol_etd) or (b.pod_eta is not null and s.pod_eta is distinct from b.pod_eta);
  if bad > 0 then raise exception 'PROOF FAILED: % bookings had a value changed', bad; end if;
  -- locked (closed) bookings untouched
  select count(*) into bad from public.ff_shipments s join p0802_before b on b.id = s.id
   where b.locked and (s.etd, s.eta, s.pol_etd, s.pod_eta) is distinct from (b.etd, b.eta, b.pol_etd, b.pod_eta);
  if bad > 0 then raise exception 'PROOF FAILED: % closed bookings changed', bad; end if;
  -- every open booking with a POL ETD now has an etd
  select count(*) into bad from public.ff_shipments s join p0802_before b on b.id = s.id
   where not b.locked and s.pol_etd is not null and s.etd is null;
  if bad > 0 then raise exception 'PROOF FAILED: % open bookings still have no etd', bad; end if;
  -- trigger: moving POL ETD moves etd when etd followed it
  select s.id, s.etd into tid, old_etd from public.ff_shipments s join p0802_before b on b.id = s.id
   where not b.locked and s.pol_etd is not null and s.etd = s.pol_etd limit 1;
  if tid is not null then
    update public.ff_shipments set pol_etd = pol_etd + interval '3 days' where id = tid;
    if (select etd from public.ff_shipments where id = tid) is distinct from old_etd + interval '3 days' then raise exception 'PROOF FAILED: trigger did not move etd'; end if;
  else
    raise notice 'no open booking with a POL ETD; trigger check skipped';
  end if;
end $$;
select 'checks passed' as result;
rollback;
