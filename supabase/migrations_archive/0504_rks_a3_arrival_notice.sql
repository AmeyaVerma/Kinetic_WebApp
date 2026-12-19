-- 0504 (RKS 10 Dec spec, A3): arrival notice mail, ONE per customer per vessel. Nothing is sent: a notice is written to notification_outbox as
-- 'Queued' with provider 'off:system@rks-global.com' (the agreed sender), and no sender is connected, so it stays queued until sending is switched on.
-- rks_arrival_groups(): import bookings (not test/deleted/closed) arriving from 2 days ago to 14 days ahead whose Arrival notice step is not ticked,
-- grouped by customer + vessel + voyage. rks_queue_arrival_notice(): Admin or the 'mail.arrival' tick; one per group (a second click does nothing).
create or replace function public.rks_arrival_groups()
returns table (party_id uuid, party_name text, party_email text, vessel text, voyage text, eta date, bookings jsonb, queued boolean)
language sql stable security invoker set search_path to 'public'
as $$
  with x as (
    select f.id, f.tenant_id, f.ref, f.booking_party_id as pid, coalesce(p.display_name, p.legal_name, f.customer_name) as pname, nullif(trim(p.email), '') as pmail,
           coalesce(f.vessel_name, '') as vsl, coalesce(f.voyage_no, '') as voy, coalesce(f.fpod_eta, f.pod_eta, f.eta)::date as e,
           (select count(*) from public.ff_containers c where c.ff_shipment_id = f.id) as nc
      from public.ff_shipments f
      left join public.parties p on p.id = f.booking_party_id
     where f.tenant_id = public.auth_tenant_id() and f.booking_party_id is not null
       and f.booking_type = 'Import' and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
       and coalesce(f.fpod_eta, f.pod_eta, f.eta)::date between (now() at time zone 'Asia/Kolkata')::date - 2 and (now() at time zone 'Asia/Kolkata')::date + 14
       and not exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id
                        where t.ff_shipment_id = f.id and t.unticked_at is null and not t.skipped and s.code = 'imp_arrival_notice')
  )
  select x.pid, x.pname, x.pmail, x.vsl, x.voy, min(x.e),
         jsonb_agg(jsonb_build_object('id', x.id, 'ref', x.ref, 'containers', x.nc) order by x.ref),
         exists (select 1 from public.notification_outbox o where o.tenant_id = public.auth_tenant_id() and o.event_type = 'arrival_notice'
                  and o.entity_id = x.pid::text || '|' || x.vsl || '|' || x.voy)
    from x group by x.pid, x.pname, x.pmail, x.vsl, x.voy order by 6, 2;
$$;
revoke all on function public.rks_arrival_groups() from public, anon;
grant execute on function public.rks_arrival_groups() to authenticated;

create or replace function public.rks_queue_arrival_notice(p_party uuid, p_vessel text, p_voyage text, p_subject text, p_body text)
returns text language plpgsql security definer set search_path to 'public'
as $$
declare v_t uuid := public.auth_tenant_id(); v_mail text; v_key text := p_party::text || '|' || coalesce(p_vessel, '') || '|' || coalesce(p_voyage, '');
begin
  if v_t is null or not (public.is_admin() or public.can('mail.arrival.use')) then raise exception 'You are not allowed to queue arrival notices'; end if;
  select nullif(trim(email), '') into v_mail from public.parties where id = p_party and tenant_id = v_t;
  if not found then raise exception 'That customer is not in this company'; end if;
  if exists (select 1 from public.notification_outbox where tenant_id = v_t and event_type = 'arrival_notice' and entity_id = v_key) then return 'already'; end if;
  insert into public.notification_outbox (tenant_id, event_type, channel, recipient, subject, body, entity_type, entity_id, status, provider)
  values (v_t, 'arrival_notice', 'email', v_mail, left(p_subject, 300), left(p_body, 8000), 'arrival_notice', v_key, case when v_mail is null then 'Skipped' else 'Queued' end, 'off:system@rks-global.com');
  return case when v_mail is null then 'no_address' else 'queued' end;
end $$;
revoke all on function public.rks_queue_arrival_notice(uuid, text, text, text, text) from public, anon;
grant execute on function public.rks_queue_arrival_notice(uuid, text, text, text, text) to authenticated;
