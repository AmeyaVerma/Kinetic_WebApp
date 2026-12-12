-- 0920 (12 Dec, Siddharth): each transhipment vessel gets its own POD ETA and FPOD ETA, like the main vessel on the booking.
-- Two plain date columns on ff_tranship_vessels (0733). Read / write rules and the audit trigger are unchanged (row-level, so the new
-- columns are covered). The booking page works before this is applied: it reads the old columns and keeps the two new fields disabled.
-- Needs 0733 first.
alter table public.ff_tranship_vessels
  add column if not exists pod_eta date,
  add column if not exists fpod_eta date;

comment on column public.ff_tranship_vessels.pod_eta is 'ETA of this transhipment vessel at the booking''s POD (0920).';
comment on column public.ff_tranship_vessels.fpod_eta is 'ETA of this transhipment vessel at the booking''s FPOD / final port (0920).';

-- FPOD ETA cannot be before POD ETA (both optional). Added as NOT VALID then validated, so a re-run is safe.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ff_tranship_vessels_fpod_after_pod') then
    alter table public.ff_tranship_vessels
      add constraint ff_tranship_vessels_fpod_after_pod check (pod_eta is null or fpod_eta is null or fpod_eta >= pod_eta) not valid;
    alter table public.ff_tranship_vessels validate constraint ff_tranship_vessels_fpod_after_pod;
  end if;
end $$;

notify pgrst, 'reload schema';
