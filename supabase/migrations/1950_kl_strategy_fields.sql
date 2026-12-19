-- 1950 Strategy data, the eight new fields (approved by Siddharth 19 Dec 2026, 12:37 PM IST "Add all 8"). Built from Kinetic,
-- on company-neutral tables, so RKS's strategy build can use the same columns instead of adding its own.
--
-- 1) enquiries (shared table from 1560, Admin only):
--    source         where the enquiry came from: mail, portal, phone, agent, referral, walk_in
--    received_at    when it came in, date and time (enquiry_date stays the day)
--    lost_to        the forwarder or line that won it instead (optional, only kept on Lost)
--    quote_version  how many times we quoted it (1 = first quote; each re-quote adds 1)
-- 2) bookings (Kinetic NVOCC bookings; RKS and Fedrex do not use this table for freight):
--    business_type          free_hand, nominated_agent (an overseas agent handed it to us), nominated_hq (the customer's head office)
--    nominated_by_agent_id  the agent that nominated it, when business_type is nominated_agent
--    request_sent_at        booking request sent to the carrier, date and time
--    confirmed_at           carrier's confirmation received, date and time
--    booking_copy_sent_at   booking copy sent to the customer, date and time
-- 3) party_lane_capacity: a customer's lanes with all forwarders (lane, boxes a month, current forwarder, line). Admin only,
--    the same rule as party_sales_profile.
-- 4) kl_settings 'strategy_idle_alert' for Kinetic: the Admin home alert for a port with many idle boxes (default 20 boxes idle
--    15 days or more). Inserted only when the key is not there.
-- No sales owner anywhere (bookings.sales_owner_id stays unused). Nothing else changes. Undo: 1950_undo.sql.
begin;

-- 1) enquiries
alter table public.enquiries
  add column if not exists source text,
  add column if not exists received_at timestamptz,
  add column if not exists lost_to text,
  add column if not exists quote_version integer not null default 1;
alter table public.enquiries drop constraint if exists enquiries_source_known;
alter table public.enquiries add constraint enquiries_source_known
  check (source is null or source in ('mail', 'portal', 'phone', 'agent', 'referral', 'walk_in'));
alter table public.enquiries drop constraint if exists enquiries_quote_version_positive;
alter table public.enquiries add constraint enquiries_quote_version_positive check (quote_version >= 1 and quote_version <= 99);

-- "Lost to" is part of the loss record: cleared when the enquiry is not Lost (1560's trigger clears the other loss fields)
create or replace function public.enquiries_lost_to_tidy() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status is distinct from 'Lost' then new.lost_to := null; end if;
  new.lost_to := nullif(btrim(new.lost_to), '');
  return new;
end $$;
revoke all on function public.enquiries_lost_to_tidy() from public, anon, authenticated;
drop trigger if exists a01_enquiries_lost_to_tidy on public.enquiries;
create trigger a01_enquiries_lost_to_tidy before insert or update on public.enquiries
  for each row execute function public.enquiries_lost_to_tidy();

-- 2) bookings
alter table public.bookings
  add column if not exists business_type text,
  add column if not exists nominated_by_agent_id uuid references public.agents(id) on delete set null,
  add column if not exists request_sent_at timestamptz,
  add column if not exists confirmed_at timestamptz,
  add column if not exists booking_copy_sent_at timestamptz;
alter table public.bookings drop constraint if exists bookings_business_type_known;
alter table public.bookings add constraint bookings_business_type_known
  check (business_type is null or business_type in ('free_hand', 'nominated_agent', 'nominated_hq'));
alter table public.bookings drop constraint if exists bookings_confirmed_after_request;
alter table public.bookings add constraint bookings_confirmed_after_request
  check (request_sent_at is null or confirmed_at is null or confirmed_at >= request_sent_at) not valid;
create index if not exists bookings_nominated_by_agent_idx on public.bookings (nominated_by_agent_id) where nominated_by_agent_id is not null;

-- 3) customer lane capacity
create table if not exists public.party_lane_capacity (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null default public.auth_tenant_id() references public.tenants(id),
  party_id          uuid not null references public.parties(id) on delete cascade,
  direction         text check (direction is null or direction in ('Import', 'Export', 'Cross trade')),
  pol               text,
  pod               text,
  boxes_per_month   integer check (boxes_per_month is null or boxes_per_month >= 0),
  current_forwarder text,
  line              text,
  note              text,
  updated_at        timestamptz not null default now(),
  updated_by_name   text,
  constraint party_lane_capacity_has_lane check (nullif(btrim(coalesce(pol, '')), '') is not null or nullif(btrim(coalesce(pod, '')), '') is not null)
);
create index if not exists party_lane_capacity_party_idx on public.party_lane_capacity (party_id);
create index if not exists party_lane_capacity_tenant_idx on public.party_lane_capacity (tenant_id);
drop trigger if exists party_lane_capacity_audit on public.party_lane_capacity;
create trigger party_lane_capacity_audit after insert or update or delete on public.party_lane_capacity
  for each row execute function public.audit_row_change();
alter table public.party_lane_capacity enable row level security;
drop policy if exists "party lane capacity admin only" on public.party_lane_capacity;
create policy "party lane capacity admin only" on public.party_lane_capacity for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin')
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin'
    and exists (select 1 from public.parties p where p.id = party_id and p.tenant_id = (select public.auth_tenant_id())));
revoke all on public.party_lane_capacity from anon;
grant select, insert, update, delete on public.party_lane_capacity to authenticated;

-- 4) Kinetic idle-port alert limit
insert into public.kl_settings (tenant_id, key, value, note, updated_by)
select t.id, 'strategy_idle_alert', '{"boxes": 20, "days": 15}'::jsonb,
       'Admin home alert: a port with at least this many boxes idle this many days or more (1950)', 'SQL 1950'
  from public.tenants t
 where t.id = '346b813c-572d-487a-ba55-e800f04753fd'
   and not exists (select 1 from public.kl_settings s where s.tenant_id = t.id and s.key = 'strategy_idle_alert');

commit;
