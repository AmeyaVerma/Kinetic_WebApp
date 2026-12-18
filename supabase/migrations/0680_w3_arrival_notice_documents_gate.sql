-- 0680 (Wave 3, Siddharth's idea 1): the arrival notice stays locked until the import checklist is in: MBL, HBL, invoice and packing list (one upload, slot CI_PL).
-- The Documents tab already shows the lock (T3). This makes the database say the same, so Home and the Document maker cannot get round it:
--   1. rks_arrival_missing(ff): which of the four are still missing (empty list = ready).
--   2. rks_arrival_groups(): the Home card lists only bookings that are ready (same columns as before).
--   3. rks_arrival_blocked(): the bookings in the same window that are NOT ready, with what each is missing, so Home can show why.
--   4. a trigger: no Cargo Arrival Notice file can be added to an RKS import booking while one of the four is missing.
-- RKS only. Nothing is deleted or changed in existing rows. Safe to run twice.

create or replace function public.rks_arrival_missing(p_ff uuid) returns text[]
language sql stable security definer set search_path to 'public' as $$
  select array_remove(array[
    case when exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'MBL' and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') then null else 'MBL' end,
    case when exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'HBL' and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') then null else 'HBL' end,
    case when exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'CI_PL' and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') then null else 'Invoice' end,
    case when exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'CI_PL' and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') then null else 'Packing list' end
  ], null)
$$;
revoke all on function public.rks_arrival_missing(uuid) from public, anon;
grant execute on function public.rks_arrival_missing(uuid) to authenticated;

-- Home card: only bookings whose four documents are in (everything else about it is as before)
create or replace function public.rks_arrival_groups()
returns table (party_id uuid, party_name text, party_email text, vessel text, voyage text, eta date, bookings jsonb, queued boolean)
language sql stable set search_path to 'public' as $$
  with x as (
    select f.id, f.tenant_id, f.ref, f.booking_party_id as pid, coalesce(p.display_name, p.legal_name, f.customer_name) as pname, nullif(trim(p.email), '') as pmail,
           coalesce(f.vessel_name, '') as vsl, coalesce(f.voyage_no, '') as voy, coalesce(f.fpod_eta, f.pod_eta, f.eta)::date as e,
           (select count(*) from public.ff_containers c where c.ff_shipment_id = f.id) as nc
      from public.ff_shipments f
      left join public.parties p on p.id = f.booking_party_id
     where f.tenant_id = public.auth_tenant_id() and f.booking_party_id is not null
       and f.booking_type = 'Import' and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
       and coalesce(f.fpod_eta, f.pod_eta, f.eta)::date between (now() at time zone 'Asia/Kolkata')::date - 2 and (now() at time zone 'Asia/Kolkata')::date + 14
       and cardinality(public.rks_arrival_missing(f.id)) = 0
       and not exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id
                        where t.ff_shipment_id = f.id and t.unticked_at is null and not t.skipped and s.code = 'imp_arrival_notice')
  )
  select x.pid, x.pname, x.pmail, x.vsl, x.voy, min(x.e),
         jsonb_agg(jsonb_build_object('id', x.id, 'ref', x.ref, 'containers', x.nc) order by x.ref),
         exists (select 1 from public.notification_outbox o where o.tenant_id = public.auth_tenant_id() and o.event_type = 'arrival_notice'
                  and o.entity_id = x.pid::text || '|' || x.vsl || '|' || x.voy)
    from x group by x.pid, x.pname, x.pmail, x.vsl, x.voy order by 6, 2;
$$;

-- Home card: the bookings that would be listed but are locked, and what each is missing
create or replace function public.rks_arrival_blocked()
returns table (ff_id uuid, ref text, customer text, eta date, missing text[])
language sql stable security definer set search_path to 'public' as $$
  select f.id, f.ref, coalesce(p.display_name, p.legal_name, f.customer_name), coalesce(f.fpod_eta, f.pod_eta, f.eta)::date, public.rks_arrival_missing(f.id)
    from public.ff_shipments f
    left join public.parties p on p.id = f.booking_party_id
   where f.tenant_id = public.auth_tenant_id() and public.is_rks_tenant(f.tenant_id) and public.can_read_ff()
     and f.booking_type = 'Import' and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
     and coalesce(f.fpod_eta, f.pod_eta, f.eta)::date between (now() at time zone 'Asia/Kolkata')::date - 2 and (now() at time zone 'Asia/Kolkata')::date + 14
     and cardinality(public.rks_arrival_missing(f.id)) > 0
     and not exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id
                      where t.ff_shipment_id = f.id and t.unticked_at is null and not t.skipped and s.code = 'imp_arrival_notice')
   order by 4, 2
$$;
revoke all on function public.rks_arrival_blocked() from public, anon;
grant execute on function public.rks_arrival_blocked() to authenticated;

-- The same rule at the file level: a Cargo Arrival Notice cannot be added while a document is missing
create or replace function public.guard_arrival_notice_docs() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_miss text[]; v_type text;
begin
  if new.slot <> 'CAN' or not public.is_rks_tenant(new.tenant_id) then return new; end if;
  select booking_type into v_type from public.ff_shipments where id = new.ff_shipment_id;
  if v_type is distinct from 'Import' then return new; end if;
  v_miss := public.rks_arrival_missing(new.ff_shipment_id);
  if cardinality(v_miss) > 0 then
    raise exception 'The arrival notice is locked until these are in: %.', array_to_string(v_miss, ', ') using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists guard_arrival_notice_docs on public.ff_doc_files;
create trigger guard_arrival_notice_docs before insert on public.ff_doc_files for each row execute function public.guard_arrival_notice_docs();
