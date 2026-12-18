-- 0681 (Wave 3, Siddharth's idea 2): three more warnings on the warning tab (rks_alerts, as left by 0626):
--   eta_passed        the ETA at the discharge port has passed more than a day ago and no container is marked discharged yet
--   duplicate_hbl     the same HBL number is on two live bookings
--   do_expiring       the delivery order stops being valid in 2 days or less (needs the new date "DO valid upto" on the booking)
-- They are added to the raw list the function already builds, so they follow the same filters (Admin critical list, per-person switches).
-- Adds one column: ff_shipments.do_valid_upto (date, optional). Test and closed bookings are left out. Safe to run twice.

alter table public.ff_shipments add column if not exists do_valid_upto date;

do $$
declare d text; n text; br text;
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  if d like '%eta_passed%' then return; end if;
  br := $b$    union all
    select 'eta_passed'::text, 'amber'::text, 'ETA passed on ' || f.ref, 'Expected ' || to_char(coalesce(f.fpod_eta, f.pod_eta, f.eta), 'DD Mon') || ' and no container is marked discharged yet', '/freight/' || f.id, 'etap-' || f.id || '-' || current_date
      from public.ff_shipments f
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false) and coalesce(f.lc_closed, false) = false and coalesce(f.on_hold, false) = false
       and f.booking_type = 'Import' and coalesce(f.workflow_status, '') not in ('Cancelled', 'Completed', 'Closed')
       and coalesce(f.fpod_eta, f.pod_eta, f.eta)::date < current_date - 1
       and exists (select 1 from public.ff_containers c where c.ff_shipment_id = f.id)
       and not exists (select 1 from public.ff_containers c where c.ff_shipment_id = f.id and c.discharged_on is not null)
    union all
    select 'duplicate_hbl'::text, 'red'::text, 'HBL ' || f.hbl_no || ' is on two bookings', f.ref || ' and ' || string_agg(o.ref, ', ' order by o.ref), '/freight/' || f.id, 'dhbl-' || f.id || '-' || lower(f.hbl_no)
      from public.ff_shipments f
      join public.ff_shipments o on o.tenant_id = f.tenant_id and lower(btrim(o.hbl_no)) = lower(btrim(f.hbl_no)) and o.id <> f.id and o.deleted_at is null and not coalesce(o.is_test, false)
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false) and coalesce(f.lc_closed, false) = false and nullif(btrim(f.hbl_no), '') is not null
       and f.parent_id is distinct from o.id and o.parent_id is distinct from f.id and f.parent_id is distinct from o.parent_id
     group by f.id, f.ref, f.hbl_no
    union all
    select 'do_expiring'::text, (case when f.do_valid_upto < current_date then 'red' else 'amber' end)::text,
           'DO ' || case when f.do_valid_upto < current_date then 'expired' else 'ends ' || to_char(f.do_valid_upto, 'DD Mon') end || ' on ' || f.ref,
           'Delivery order valid up to ' || to_char(f.do_valid_upto, 'DD Mon YYYY') || ' and the containers are not returned yet', '/freight/' || f.id, 'doe-' || f.id || '-' || current_date
      from public.ff_shipments f
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false) and coalesce(f.lc_closed, false) = false
       and f.booking_type = 'Import' and f.do_valid_upto is not null and f.do_valid_upto <= current_date + 2
       and coalesce(f.workflow_status, '') not in ('Cancelled', 'Completed', 'Closed')
$b$;
  n := replace(d, E'    union all\n    select ''quote_expiring''', br || E'    union all\n    select ''quote_expiring''');
  if n = d then raise exception 'rks_alerts text not as expected'; end if;
  execute n;
end $$;
