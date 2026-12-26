-- A second run stops here and changes nothing; 3568_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3568 and signature = '(done)') then raise exception '3568 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3568 DATA, Kinetic (D12): voyages whose arrival at the port of discharge is BEFORE the sailing, only those used by an OPEN booking.
-- The rule, and why. 189 of the 250 Kinetic voyages carry this. On 182 of them the "arrival" is 1 or 2 days before the sailing, and nearly all came from the old ERP,
-- where a voyage had one port with one ETA and one ETD. So the date is the ship's arrival at the LOADING port, sitting in the box for the port of discharge.
--   * arrival 1 to 3 days before the sailing and no arrival at the loading port typed: the date moves to "POL ETA"; the arrival at the port of discharge becomes blank.
--   * anything else is not touched and is listed as a warning, for a person.
-- No arrival date is made up: the real one is typed by a person (the Kinetic Home lists bookings without one). An import that has its actual arrival date keeps it.
-- Every old value stays in _kl_voyage_dates_before; the undo puts them back where nobody has typed a newer date since.
-- On the copy of 25 Dec this changes 9 voyages, used by 13 open bookings. Voyage, sailing, "arrival" that moves:
--   06d7208b 19 Jul 2026, 18 Jul (KLNVO2627000021, 022, 024, 026) | 2fab66a9 20 May, 19 May (007) | 3b0838a0 6 Aug, 5 Aug (002) | 5e2353a3 15 Jul, 14 Jul (004) | 941bb547 2 Jul, 1 Jul (019)
--   aa01f812 31 Jul, 30 Jul (028, 029) | bb6fdef1 4 Jul, 2 Jul (017, and the closed 013) | e022827a 3 May, 2 May (003) | ff251786 7 Jul, 6 Jul (020)
-- A closed booking on the same voyage (013) keeps the dates it was closed with.
create table if not exists public._kl_voyage_dates_before (voyage_id uuid primary key, tenant_id uuid not null, pol_eta date, pol_etd date, pod_eta date, eta date, etd date, open_bookings text[] not null, closed_kept jsonb not null default '[]', changed_at timestamptz not null default now());
alter table public._kl_voyage_dates_before enable row level security;
revoke all on public._kl_voyage_dates_before from public, anon, authenticated;
do $d$
declare v record; c record; v_closed jsonb; n int := 0;
begin
  for v in select w.*, (select array_agg(b.booking_ref order by b.booking_ref) from public.bookings b where b.module = 'nvocc' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not public._kl_closed(b.id)
                          and (b.voyage_id = w.id or b.vessel_legs @> jsonb_build_array(jsonb_build_object('voyageId', w.id::text)))) refs
             from public.vessel_voyages w where public.kl_tenant(w.tenant_id) and w.pod_eta < w.pol_etd order by w.pol_etd loop
    continue when v.refs is null;
    if v.pol_eta is not null or v.pol_etd - v.pod_eta > 3 then raise warning '3568: voyage % (sailing %, arrival %) is for a person: %', v.id, v.pol_etd, v.pod_eta, array_to_string(v.refs, ', '); continue; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'eta', b.eta, 'etd', b.etd, 'legs', b.vessel_legs)), '[]') into v_closed from public.bookings b where public._kl_closed(b.id) and (b.voyage_id = v.id or b.vessel_legs @> jsonb_build_array(jsonb_build_object('voyageId', v.id::text)));
    insert into public._kl_voyage_dates_before (voyage_id, tenant_id, pol_eta, pol_etd, pod_eta, eta, etd, open_bookings, closed_kept) values (v.id, v.tenant_id, v.pol_eta, v.pol_etd, v.pod_eta, v.eta, v.etd, v.refs, v_closed) on conflict do nothing;
    update public.vessel_voyages set pol_eta = v.pod_eta, pod_eta = null, eta = null where id = v.id; -- its bookings follow by the voyage's own trigger
    perform set_config('app.kl_voyage_push', '1', true);
    for c in select x.id, x.eta, x.etd, x.legs from jsonb_to_recordset(v_closed) x(id uuid, eta timestamptz, etd timestamptz, legs jsonb) loop
      update public.bookings b set vessel_legs = nullif(c.legs, 'null'::jsonb) where b.id = c.id and b.vessel_legs is distinct from nullif(c.legs, 'null'::jsonb);
      update public.bookings b set eta = c.eta, etd = c.etd where b.id = c.id and (b.eta, b.etd) is distinct from (c.eta, c.etd);
    end loop;
    perform set_config('app.kl_voyage_push', '', true);
    n := n + 1;
  end loop;
  raise notice '3568: % voyages corrected', n;
end $d$;

insert into public._functions_before (migration, signature, body) values (3568, '(done)', 'select 1');
