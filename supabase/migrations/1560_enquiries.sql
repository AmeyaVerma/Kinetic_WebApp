-- 1560 (RKS change 6 of the 19 Dec list, approved by Siddharth 18 Dec 11:46 PM IST "okay"): Enquiries, Admin only.
--
-- 1) enquiries: one row per enquiry before a booking. Customer, shipper, containers (type and count), POL, POD, FPOD, agent,
--    the rate we quoted and comments. Status Open, Won or Lost. Lost needs a reason: rate didn't work (with the rate the customer
--    wanted), no equipment, no space or vessel, customer dropped it, or agent didn't confirm. Won can carry the booking it became
--    (booking_id, set by "Convert to booking"). Numbered ENQ-0001 upwards per company.
-- 2) party_sales_profile: how many boxes a month a customer ships in total (all forwarders), set on the party page. The reports
--    set it against what they give us.
--
-- Both tables are company-scoped (tenant_id) and Admin only: staff cannot read, add, change or delete a row, whatever their ticks.
-- Nothing else is changed. The agent lag (booking request sent -> confirmed booking copy) is read from the two dates every booking
-- already saves (ff_shipments.dsr_booking_request_sent and dsr_booking_confirmed, filled by the lifecycle), so no column is added there.
-- The tables carry no company rule of their own, so Kinetic can use the same tables when it builds this change.
-- Undo: 1560_undo.sql.
begin;

-- 1) enquiries
create table if not exists public.enquiries (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null default public.auth_tenant_id() references public.tenants(id),
  enquiry_no        text,
  enquiry_date      date not null default ((now() at time zone 'Asia/Kolkata')::date),
  direction         text check (direction in ('Import', 'Export')),
  customer_party_id uuid references public.parties(id) on delete set null,
  customer_name     text not null check (length(btrim(customer_name)) > 0),
  shipper_party_id  uuid references public.parties(id) on delete set null,
  shipper_name      text,
  containers        jsonb not null default '[]'::jsonb check (jsonb_typeof(containers) = 'array'),
  pol_id            uuid,
  pol               text,
  pod_id            uuid,
  pod               text,
  fpod_id           uuid,
  fpod              text,
  agent_id          uuid references public.agents(id) on delete set null,
  agent_name        text,
  quoted_rate       numeric check (quoted_rate is null or quoted_rate >= 0),
  quoted_currency   text not null default 'USD',
  status            text not null default 'Open' check (status in ('Open', 'Won', 'Lost')),
  loss_reason       text check (loss_reason in ('rate', 'no_equipment', 'no_space', 'customer_dropped', 'agent_not_confirmed')),
  wanted_rate       numeric check (wanted_rate is null or wanted_rate >= 0),
  loss_note         text,
  comments          text,
  booking_id        uuid references public.ff_shipments(id) on delete set null,
  decided_at        timestamptz,
  decided_by_name   text,
  created_at        timestamptz not null default now(),
  created_by        uuid default auth.uid(),
  created_by_name   text,
  updated_at        timestamptz not null default now(),
  constraint enquiries_lost_has_reason check (status <> 'Lost' or loss_reason is not null),
  constraint enquiries_rate_reason_has_rate check (loss_reason is distinct from 'rate' or wanted_rate is not null),
  constraint enquiries_no_unique unique (tenant_id, enquiry_no)
);
create index if not exists enquiries_tenant_date_idx on public.enquiries (tenant_id, enquiry_date desc);
create index if not exists enquiries_customer_idx on public.enquiries (customer_party_id);
create index if not exists enquiries_booking_idx on public.enquiries (booking_id);

-- number, tidy text, keep loss fields only on Lost, stamp who decided and when
create or replace function public.enquiries_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('enquiry_no:' || new.tenant_id::text));
    select coalesce(max(nullif(substring(e.enquiry_no from '(\d+)$'), '')::int), 0) + 1 into v_n
      from public.enquiries e where e.tenant_id = new.tenant_id;
    new.enquiry_no := 'ENQ-' || lpad(v_n::text, 4, '0');
    new.created_at := now();
    new.created_by := auth.uid();
  else
    new.enquiry_no := old.enquiry_no;
    new.tenant_id := old.tenant_id;
    new.created_at := old.created_at;
    new.created_by := old.created_by;
  end if;
  new.customer_name := btrim(new.customer_name);
  new.shipper_name := nullif(btrim(coalesce(new.shipper_name, '')), '');
  new.pol := nullif(btrim(coalesce(new.pol, '')), '');
  new.pod := nullif(btrim(coalesce(new.pod, '')), '');
  new.fpod := nullif(btrim(coalesce(new.fpod, '')), '');
  new.agent_name := nullif(btrim(coalesce(new.agent_name, '')), '');
  new.comments := nullif(btrim(coalesce(new.comments, '')), '');
  if new.status <> 'Lost' then
    new.loss_reason := null; new.wanted_rate := null; new.loss_note := null;
  else
    new.loss_note := nullif(btrim(coalesce(new.loss_note, '')), '');
    if new.loss_reason <> 'rate' then new.wanted_rate := null; end if;
  end if;
  if new.status <> 'Won' then new.booking_id := null; end if;
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    new.decided_at := case when new.status = 'Open' then null else now() end;
    if new.status = 'Open' then new.decided_by_name := null; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.enquiries_before_write() from public, anon, authenticated;

drop trigger if exists a00_enquiries_before_write on public.enquiries;
create trigger a00_enquiries_before_write before insert or update on public.enquiries
  for each row execute function public.enquiries_before_write();
drop trigger if exists enquiries_audit on public.enquiries;
create trigger enquiries_audit after insert or update or delete on public.enquiries
  for each row execute function public.audit_row_change();

alter table public.enquiries enable row level security;
drop policy if exists "enquiries admin only" on public.enquiries;
create policy "enquiries admin only" on public.enquiries for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin')
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');
revoke all on public.enquiries from anon;
grant select, insert, update, delete on public.enquiries to authenticated;

-- 2) customer capacity
create table if not exists public.party_sales_profile (
  party_id               uuid primary key references public.parties(id) on delete cascade,
  tenant_id              uuid not null default public.auth_tenant_id() references public.tenants(id),
  monthly_capacity_boxes integer check (monthly_capacity_boxes is null or monthly_capacity_boxes >= 0),
  note                   text,
  updated_at             timestamptz not null default now(),
  updated_by_name        text
);
create index if not exists party_sales_profile_tenant_idx on public.party_sales_profile (tenant_id);
drop trigger if exists party_sales_profile_audit on public.party_sales_profile;
create trigger party_sales_profile_audit after insert or update or delete on public.party_sales_profile
  for each row execute function public.audit_row_change();

alter table public.party_sales_profile enable row level security;
drop policy if exists "party sales profile admin only" on public.party_sales_profile;
create policy "party sales profile admin only" on public.party_sales_profile for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin')
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin'
    and exists (select 1 from public.parties p where p.id = party_id and p.tenant_id = (select public.auth_tenant_id())));
revoke all on public.party_sales_profile from anon;
grant select, insert, update, delete on public.party_sales_profile to authenticated;

commit;
