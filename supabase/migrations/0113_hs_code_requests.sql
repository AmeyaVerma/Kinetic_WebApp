-- Requesting a missing HS code (spec v2): "Customers search the master; if a
-- code is missing they request it, and an Admin approves before it joins the
-- master."
--
-- Approving adds the code to the shared HS master as Active. The code must be a
-- six-digit number whose four-digit heading is already in the master, and must
-- not already exist, so the master cannot be given a code that does not fit
-- its own structure.

create table if not exists public.hs_code_requests (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null default public.default_tenant_id() references public.tenants(id),
  requested_by_user uuid not null,
  code              text not null check (code ~ '^[0-9]{6}$'),
  description       text not null check (length(trim(description)) >= 3),
  reason            text,
  status            text not null default 'Submitted' check (status in ('Submitted', 'Approved', 'Rejected')),
  reject_reason     text,
  decided_by        text,
  decided_at        timestamptz,
  created_at        timestamptz not null default now()
);

alter table public.hs_code_requests enable row level security;

drop policy if exists "portal raises hs_code_requests" on public.hs_code_requests;
create policy "portal raises hs_code_requests" on public.hs_code_requests for insert to authenticated
  with check (requested_by_user = auth.uid() and status = 'Submitted' and public.portal_kind() is not null);

drop policy if exists "portal reads own hs_code_requests" on public.hs_code_requests;
create policy "portal reads own hs_code_requests" on public.hs_code_requests for select to authenticated
  using (requested_by_user = auth.uid());

drop policy if exists "staff read hs_code_requests" on public.hs_code_requests;
create policy "staff read hs_code_requests" on public.hs_code_requests for select to authenticated
  using (tenant_id = public.auth_tenant_id() and public.is_staff());

create or replace function public.decide_hs_code_request(p_id uuid, p_approve boolean, p_reason text default null)
returns void
language plpgsql security definer set search_path to 'public'
as $fn$
declare
  v_row public.hs_code_requests%rowtype;
  v_me  text;
begin
  if not public.is_approver() then
    raise exception 'Only an Admin or an Approver can decide an HS code request.'
      using errcode = 'insufficient_privilege';
  end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then
    raise exception 'A rejection needs a reason, which the requester sees.' using errcode = 'restrict_violation';
  end if;
  select * into v_row from public.hs_code_requests
   where id = p_id and tenant_id = public.auth_tenant_id() for update;
  if not found then
    raise exception 'That request does not exist.' using errcode = 'no_data_found';
  end if;
  if v_row.status <> 'Submitted' then
    raise exception 'That request was already %.', lower(v_row.status) using errcode = 'restrict_violation';
  end if;

  select name into v_me from public.profiles where id = auth.uid();

  if p_approve then
    if exists (select 1 from public.hs_codes where code = v_row.code) then
      raise exception 'HS code % is already in the master.', v_row.code using errcode = 'restrict_violation';
    end if;
    if not exists (select 1 from public.hs_headings where code = left(v_row.code, 4)) then
      raise exception 'Heading % is not in the HS master, so % cannot be added under it.', left(v_row.code, 4), v_row.code
        using errcode = 'restrict_violation';
    end if;
    insert into public.hs_codes (code, code_dotted, description, heading_code, code_digits, nomenclature, status)
    values (v_row.code, left(v_row.code, 4) || '.' || right(v_row.code, 2), trim(v_row.description),
            left(v_row.code, 4), 6, 'Added on request', 'Active');
  end if;

  update public.hs_code_requests
     set status = case when p_approve then 'Approved' else 'Rejected' end,
         reject_reason = case when p_approve then null else trim(p_reason) end,
         decided_by = coalesce(v_me, 'staff'), decided_at = now()
   where id = p_id;
end
$fn$;

-- Tell staff when one arrives, and the requester when it is decided.
create or replace function public.notify_hs_code_request()
returns trigger
language plpgsql security definer set search_path to 'public'
as $fn$
begin
  if tg_op = 'INSERT' then
    perform public.notify_decision_makers(
      new.tenant_id, 'staff.hs_code_request', 'New HS code request',
      'HS code ' || new.code || ' (' || left(new.description, 60) || ') was requested and is waiting for approval.',
      'hs_code_request', new.id::text);
  elsif new.status is distinct from old.status then
    perform public.enqueue_notification(
      new.tenant_id, 'hs_code_request.' || lower(new.status), new.requested_by_user,
      'Your HS code request',
      'Your request to add HS code ' || new.code || case new.status
        when 'Approved' then ' was approved. It is now in the master.'
        else ' was rejected' || coalesce(': ' || new.reject_reason, '.') end,
      'hs_code_request', new.id::text);
  end if;
  return new;
end
$fn$;

drop trigger if exists hs_code_requests_notify on public.hs_code_requests;
create trigger hs_code_requests_notify
after insert or update on public.hs_code_requests
for each row execute function public.notify_hs_code_request();
