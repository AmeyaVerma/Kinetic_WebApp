-- Phase 7 (database part).
--   REQ-050  daily exchange-rate table, entered by staff
--   REQ-028  duplicate GSTIN refused on parties; merge tool that repoints records
--   REQ-164  one hourly job writes alerts to the notification outbox:
--            approvals waiting more than 3 days, shipments on credit hold,
--            import free days ending within 3 days. Each is raised once.

------------------------------------------------------------- exchange rates
create table if not exists public.fx_rates (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null default public.auth_tenant_id(),
  rate_date  date not null,
  currency   text not null check (currency in ('USD','EUR','AED','GBP','SGD')),
  rate_inr   numeric not null check (rate_inr > 0),
  entered_by text,
  created_at timestamptz not null default now(),
  unique (tenant_id, rate_date, currency)
);
alter table public.fx_rates enable row level security;
drop policy if exists "staff read fx rates" on public.fx_rates;
create policy "staff read fx rates" on public.fx_rates for select to authenticated
  using (tenant_id = public.auth_tenant_id() and public.is_staff());
drop policy if exists "finance writes fx rates" on public.fx_rates;
create policy "finance writes fx rates" on public.fx_rates for all to authenticated
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin','finance','ops'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin','finance','ops'));

-- The rate on or before a date (the latest entered), or null if none.
create or replace function public.fx_rate_on(p_currency text, p_date date default current_date) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select r.rate_inr from public.fx_rates r
   where r.tenant_id = public.auth_tenant_id() and r.currency = p_currency and r.rate_date <= p_date
   order by r.rate_date desc limit 1
$$;
revoke all on function public.fx_rate_on(text, date) from public, anon;
grant execute on function public.fx_rate_on(text, date) to authenticated;

----------------------------------------------------- party duplicates, merge
alter table public.parties add column if not exists merged_into uuid;
alter table public.parties add column if not exists aliases text[] not null default '{}';

create or replace function public.guard_party_duplicate() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_other text;
begin
  if coalesce(trim(new.gstin), '') = '' then return new; end if;
  if tg_op = 'UPDATE' and new.gstin is not distinct from old.gstin then return new; end if;
  select p.display_name into v_other from public.parties p
   where upper(trim(p.gstin)) = upper(trim(new.gstin)) and p.id <> new.id and p.merged_into is null limit 1;
  if v_other is not null then
    raise exception 'A party with GSTIN % already exists: %. Open that one, or merge the two.', upper(trim(new.gstin)), v_other using errcode = 'unique_violation';
  end if;
  return new;
end $$;
drop trigger if exists guard_party_duplicate on public.parties;
create trigger guard_party_duplicate before insert or update of gstin on public.parties for each row execute function public.guard_party_duplicate();
revoke all on function public.guard_party_duplicate() from public, anon, authenticated;

-- Admin merges a duplicate into the survivor: records move across, both codes and names stay as aliases.
create or replace function public.merge_parties(p_survivor uuid, p_duplicate uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare s public.parties%rowtype; d public.parties%rowtype; nb int := 0; nf int := 0; ni int := 0; np int := 0;
begin
  if not public.is_admin() then raise exception 'Only an Admin can merge parties.' using errcode = 'insufficient_privilege'; end if;
  if p_survivor = p_duplicate then raise exception 'Choose two different parties.' using errcode = 'restrict_violation'; end if;
  select * into s from public.parties where id = p_survivor;
  select * into d from public.parties where id = p_duplicate;
  if s.id is null or d.id is null then raise exception 'That party does not exist.' using errcode = 'no_data_found'; end if;
  if d.merged_into is not null or s.merged_into is not null then raise exception 'A merged party cannot be merged again.' using errcode = 'restrict_violation'; end if;

  update public.bookings set booking_party_id = p_survivor::text, booking_party_name = coalesce(s.display_name, s.legal_name) where booking_party_id = p_duplicate::text;
  get diagnostics nb = row_count;
  update public.ff_shipments set booking_party_id = p_survivor where booking_party_id = p_duplicate;
  update public.ff_shipments set shipper_party_id = p_survivor where shipper_party_id = p_duplicate;
  update public.ff_shipments set consignee_party_id = p_survivor where consignee_party_id = p_duplicate;
  update public.ff_shipments set notify_party_id = p_survivor where notify_party_id = p_duplicate;
  get diagnostics nf = row_count;
  perform set_config('app.invoice_change_apply', '1', true);
  update public.invoices set party_id = p_survivor where party_id = p_duplicate;
  get diagnostics ni = row_count;
  perform set_config('app.invoice_change_apply', '', true);
  update public.portal_accounts set party_id = p_survivor where party_id = p_duplicate;
  get diagnostics np = row_count;
  update public.booking_requests set party_id = p_survivor where party_id = p_duplicate;
  update public.party_branches set party_id = p_survivor where party_id = p_duplicate;
  update public.party_authorized_persons set party_id = p_survivor where party_id = p_duplicate;
  update public.party_documents set party_id = p_survivor where party_id = p_duplicate;

  update public.parties set aliases = (select array(select distinct x from unnest(aliases || array[d.code, d.legal_name, d.display_name] || d.aliases) x where x is not null and x <> '')) where id = p_survivor;
  update public.parties set merged_into = p_survivor, gstin = null where id = p_duplicate;
  return jsonb_build_object('bookings', nb, 'shipments', nf, 'invoices', ni, 'portal_accounts', np);
end $$;
revoke all on function public.merge_parties(uuid, uuid) from public, anon;
grant execute on function public.merge_parties(uuid, uuid) to authenticated;

------------------------------------------------------------------- alerts
create table if not exists public.alert_log (
  kind      text not null,
  key       text not null,
  queued_at timestamptz not null default now(),
  primary key (kind, key)
);
alter table public.alert_log enable row level security;

create or replace function public.enqueue_ops_alerts() returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare r record; v_user uuid; n int := 0;
begin
  -- approvals waiting more than 3 days
  for r in select a.id, a.tenant_id, a.summary, a.requested_by from public.approvals a
            where a.status = 'Pending' and a.requested_at < now() - interval '3 days'
              and not exists (select 1 from public.alert_log l where l.kind = 'approval_overdue' and l.key = a.id::text) loop
    insert into public.alert_log (kind, key) values ('approval_overdue', r.id::text) on conflict do nothing;
    if found then
      perform public.notify_decision_makers(r.tenant_id, 'alert.approval_overdue', 'Approval waiting over 3 days',
        r.summary || ' (requested by ' || r.requested_by || ') has been waiting more than 3 days.', 'approval', r.id::text);
      n := n + 1;
    end if;
  end loop;

  -- shipments on credit hold
  for r in select f.id, f.tenant_id, f.ref from public.ff_shipments f
            where coalesce(f.credit_hold, false) and coalesce(f.workflow_status, '') <> 'Cancelled'
              and not exists (select 1 from public.alert_log l where l.kind = 'credit_hold' and l.key = f.id::text) loop
    insert into public.alert_log (kind, key) values ('credit_hold', r.id::text) on conflict do nothing;
    if found then
      perform public.notify_decision_makers(r.tenant_id, 'alert.credit_hold', 'Shipment on credit hold',
        'Shipment ' || r.ref || ' is on credit hold and needs a decision.', 'ff_shipment', r.id::text);
      n := n + 1;
    end if;
  end loop;

  -- import free days ending within 3 days
  for r in select b.id, b.tenant_id, b.booking_ref, (coalesce(b.arrival_date, b.eta::date) + b.free_days_dest) as ends_on
             from public.bookings b
            where b.direction = 'Import' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
              and b.free_days_dest is not null
              and (coalesce(b.arrival_date, b.eta::date) + b.free_days_dest) between current_date and current_date + 3
              and not exists (select 1 from public.alert_log l where l.kind = 'free_days' and l.key = b.id::text) loop
    insert into public.alert_log (kind, key) values ('free_days', r.id::text) on conflict do nothing;
    if found then
      for v_user in select m.user_id from public.memberships m where m.tenant_id = r.tenant_id and m.role = 'ops' loop
        perform public.enqueue_notification(r.tenant_id, 'alert.free_days', v_user, 'Free days ending ' || r.booking_ref,
          'Free days on ' || r.booking_ref || ' end on ' || to_char(r.ends_on, 'DD Mon YYYY') || '.', 'booking', r.id::text);
      end loop;
      n := n + 1;
    end if;
  end loop;
  return n;
end $fn$;
revoke all on function public.enqueue_ops_alerts() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'ops-alerts';
select cron.schedule('ops-alerts', '5 * * * *', $cron$select public.enqueue_ops_alerts()$cron$);
