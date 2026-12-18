-- Rolled-back proof for 0801 (dry run): running it changes no row. Ends in ROLLBACK.
begin;
create temp table p0801 as select id, etd, eta, pol_etd, pod_eta from public.ff_shipments;
\i 0801_etd_eta_dry_run.sql
do $$
begin
  if exists (select 1 from public.ff_shipments s join p0801 p on p.id = s.id
              where (s.etd, s.eta, s.pol_etd, s.pod_eta) is distinct from (p.etd, p.eta, p.pol_etd, p.pod_eta)) then
    raise exception 'PROOF FAILED: the dry run changed a booking';
  end if;
end $$;
select 'dry run changed nothing' as check, true as ok;
rollback;
