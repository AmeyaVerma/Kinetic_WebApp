-- RKS launch features: speed indexes (A), maintenance mode (B), work items and notifications with live delivery (D). RKS-only in effect; nothing existing is removed.
-- NO EMAILS are sent by anything here: the email setting is stored only, until the real email sender is set up.

------------------------------------------------------------ A. speed: indexes for growth (the database is fast at today's size)
create index if not exists ff_shipments_agent_ref_idx on public.ff_shipments (agent_ref) where agent_ref is not null;
create index if not exists ff_shipments_tenant_created_idx on public.ff_shipments (tenant_id, created_at desc) where deleted_at is null;
create index if not exists approvals_tenant_status_idx on public.approvals (tenant_id, status);
create index if not exists invoices_tenant_created_idx on public.invoices (tenant_id, created_at desc) where deleted_at is null;

------------------------------------------------------------ B. maintenance mode
alter table public.company_settings add column if not exists maintenance_on boolean not null default false;
alter table public.company_settings add column if not exists maintenance_message text;
alter table public.company_settings add column if not exists maintenance_ends_at timestamptz;
create table if not exists public.maintenance_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  switched_on boolean not null,
  message text,
  ends_at timestamptz,
  by_name text,
  at timestamptz not null default now()
);
alter table public.maintenance_log enable row level security;
drop policy if exists "maintenance log admin read" on public.maintenance_log;
create policy "maintenance log admin read" on public.maintenance_log for select using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');

-- readable by every signed-in member of the company (also one who is not Active yet), so a page already open can switch to the down page
create or replace function public.maintenance_status() returns table (maintenance_on boolean, message text, ends_at timestamptz)
language sql stable security definer set search_path to 'public' as $$
  select cs.maintenance_on, cs.maintenance_message, cs.maintenance_ends_at from public.company_settings cs where cs.tenant_id = public.kyc_tenant()
$$;
revoke all on function public.maintenance_status() from public, anon;
grant execute on function public.maintenance_status() to authenticated;

create or replace function public.set_maintenance(p_on boolean, p_message text, p_ends_at timestamptz) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_me text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change maintenance mode.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.company_settings set maintenance_on = p_on, maintenance_message = nullif(trim(p_message), ''), maintenance_ends_at = p_ends_at where tenant_id = public.auth_tenant_id();
  if not found then raise exception 'Company settings are missing.' using errcode = 'no_data_found'; end if;
  insert into public.maintenance_log (tenant_id, switched_on, message, ends_at, by_name) values (public.auth_tenant_id(), p_on, nullif(trim(p_message), ''), p_ends_at, v_me);
end $fn$;
revoke all on function public.set_maintenance(boolean, text, timestamptz) from public, anon;
grant execute on function public.set_maintenance(boolean, text, timestamptz) to authenticated;

------------------------------------------------------------ D. notifications (per person, per company; own rows only)
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null,
  type text not null,
  title text not null,
  body text,
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
alter table public.notifications enable row level security;
drop policy if exists "read own notifications" on public.notifications;
create policy "read own notifications" on public.notifications for select using (user_id = auth.uid() and tenant_id = (select public.auth_tenant_id()));
-- no insert, update or delete policy: rows are made by the server functions below, and read state is set by notifications_mark_read

create table if not exists public.notification_prefs (
  tenant_id uuid not null,
  user_id uuid not null,
  type text not null,
  enabled boolean not null default true,
  email_enabled boolean not null default false,
  primary key (tenant_id, user_id, type)
);
alter table public.notification_prefs enable row level security;
drop policy if exists "own notification prefs" on public.notification_prefs;
create policy "own notification prefs" on public.notification_prefs for select using (user_id = auth.uid() and tenant_id = (select public.auth_tenant_id()));

-- live delivery: the browser listens to its own rows (the policy above limits what it can hear)
do $do$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $do$;

create or replace function public.notify_critical(p_type text) returns boolean language sql immutable as $$ select p_type in ('approval_waiting', 'page_error') $$;

-- the one way to make a notification (server side only; nobody can call it from the browser)
create or replace function public.notify_user(p_tenant uuid, p_user uuid, p_type text, p_title text, p_body text, p_link text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_enabled boolean; v_admin boolean;
begin
  if not exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_tenant) then return; end if;
  select exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_tenant and m.role = 'admin') into v_admin;
  select enabled into v_enabled from public.notification_prefs where tenant_id = p_tenant and user_id = p_user and type = p_type;
  if coalesce(v_enabled, true) = false and not (v_admin and public.notify_critical(p_type)) then return; end if;
  insert into public.notifications (tenant_id, user_id, type, title, body, link) values (p_tenant, p_user, p_type, p_title, p_body, p_link);
end $fn$;
revoke all on function public.notify_user(uuid, uuid, text, text, text, text) from public, anon, authenticated;

create or replace function public.notify_admins(p_tenant uuid, p_type text, p_title text, p_body text, p_link text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare r record;
begin
  if not public.is_rks_tenant(p_tenant) then return; end if;
  for r in select user_id from public.memberships where tenant_id = p_tenant and role = 'admin' loop
    perform public.notify_user(p_tenant, r.user_id, p_type, p_title, p_body, p_link);
  end loop;
end $fn$;
revoke all on function public.notify_admins(uuid, text, text, text, text) from public, anon, authenticated;

create or replace function public.notifications_mark_read(p_ids uuid[] default null) returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare n integer;
begin
  update public.notifications set read_at = now() where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end $fn$;
revoke all on function public.notifications_mark_read(uuid[]) from public, anon;
grant execute on function public.notifications_mark_read(uuid[]) to authenticated;

create or replace function public.set_notification_pref(p_type text, p_enabled boolean, p_email boolean) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id();
begin
  if p_type not in ('work_assigned', 'request_decided', 'work_due_soon', 'work_overdue', 'approval_waiting', 'member_joined', 'member_suspended', 'record_deleted', 'soa_reopened', 'payment_paid', 'page_error') then
    raise exception 'Unknown notification type.' using errcode = 'restrict_violation';
  end if;
  if not p_enabled and public.notify_critical(p_type) and public.auth_role() = 'admin' then raise exception 'This alert cannot be switched off for Admins.' using errcode = 'restrict_violation'; end if;
  insert into public.notification_prefs (tenant_id, user_id, type, enabled, email_enabled) values (v_ten, auth.uid(), p_type, p_enabled, coalesce(p_email, false))
  on conflict (tenant_id, user_id, type) do update set enabled = excluded.enabled, email_enabled = excluded.email_enabled;
end $fn$;
revoke all on function public.set_notification_pref(text, boolean, boolean) from public, anon;
grant execute on function public.set_notification_pref(text, boolean, boolean) to authenticated;

------------------------------------------------------------ D. work items on bookings, document slots and lifecycle steps
create table if not exists public.work_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  ref_kind text not null default 'booking' check (ref_kind in ('booking', 'doc_slot', 'lifecycle_step')),
  ref_key text,
  assignee uuid not null,
  what text not null,
  due_at timestamptz,
  note text,
  status text not null default 'Open' check (status in ('Open', 'Done', 'Cancelled')),
  created_by uuid,
  created_by_name text,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  due_soon_notified_at timestamptz,
  overdue_notified_at timestamptz
);
create index if not exists work_items_assignee_idx on public.work_items (assignee, status, due_at);
create index if not exists work_items_shipment_idx on public.work_items (ff_shipment_id);
alter table public.work_items enable row level security;
drop policy if exists "read work items" on public.work_items;
create policy "read work items" on public.work_items for select
  using (tenant_id = (select public.auth_tenant_id()) and (assignee = auth.uid() or (select public.auth_role()) = 'admin' or (select public.can_read_ff())));
drop trigger if exists work_items_audit on public.work_items;
create trigger work_items_audit after insert or update or delete on public.work_items for each row execute function public.audit_row_change();

create or replace function public.work_assign(p jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_me text; v_id uuid; v_ff uuid := (p ->> 'ff_shipment_id')::uuid; v_who uuid := (p ->> 'assignee')::uuid; v_ref text; v_what text := trim(coalesce(p ->> 'what', ''));
begin
  if public.auth_role() not in ('admin', 'documentation') then raise exception 'Only Admin and Documentation can assign work.' using errcode = 'insufficient_privilege'; end if;
  if v_what = '' then raise exception 'Say what the work is.' using errcode = 'restrict_violation'; end if;
  select ref into v_ref from public.ff_shipments where id = v_ff and tenant_id = v_ten and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not exists (select 1 from public.memberships where user_id = v_who and tenant_id = v_ten and role not in ('customer', 'agent')) then raise exception 'Choose a member of this company.' using errcode = 'restrict_violation'; end if;
  if coalesce(p ->> 'ref_kind', 'booking') not in ('booking', 'doc_slot', 'lifecycle_step') then raise exception 'Unknown kind of work.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.work_items (tenant_id, ff_shipment_id, ref_kind, ref_key, assignee, what, due_at, note, created_by, created_by_name)
  values (v_ten, v_ff, coalesce(p ->> 'ref_kind', 'booking'), nullif(p ->> 'ref_key', ''), v_who, v_what, nullif(p ->> 'due_at', '')::timestamptz, nullif(trim(coalesce(p ->> 'note', '')), ''), auth.uid(), v_me) returning id into v_id;
  perform public.notify_user(v_ten, v_who, 'work_assigned', 'New work: ' || v_what, v_ref || coalesce(' · due ' || to_char(nullif(p ->> 'due_at', '')::timestamptz at time zone 'Asia/Kolkata', 'DD Mon HH24:MI'), '') || ' · from ' || coalesce(v_me, 'an Admin'), '/work');
  return v_id;
end $fn$;
revoke all on function public.work_assign(jsonb) from public, anon;
grant execute on function public.work_assign(jsonb) to authenticated;

create or replace function public.work_set_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare w public.work_items%rowtype;
begin
  if p_status not in ('Open', 'Done', 'Cancelled') then raise exception 'Choose Open, Done or Cancelled.' using errcode = 'restrict_violation'; end if;
  select * into w from public.work_items where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That work item does not exist.' using errcode = 'no_data_found'; end if;
  if p_status = 'Done' and not (w.assignee = auth.uid() or public.auth_role() = 'admin') then raise exception 'Only the person it is assigned to, or an Admin, can mark it Done.' using errcode = 'insufficient_privilege'; end if;
  if p_status in ('Cancelled', 'Open') and not (w.created_by = auth.uid() or public.auth_role() = 'admin') then raise exception 'Only the person who assigned it, or an Admin, can cancel or reopen it.' using errcode = 'insufficient_privilege'; end if;
  update public.work_items set status = p_status, done_at = case when p_status = 'Done' then now() else null end where id = p_id;
end $fn$;
revoke all on function public.work_set_status(uuid, text) from public, anon;
grant execute on function public.work_set_status(uuid, text) to authenticated;

-- due in 2 hours / overdue: a once-a-minute job (pg_cron), each notified once
create or replace function public.work_tick() returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare w record; n integer := 0; v_ref text;
begin
  for w in select * from public.work_items where status = 'Open' and due_at is not null and due_soon_notified_at is null and due_at > now() and due_at <= now() + interval '2 hours' loop
    select ref into v_ref from public.ff_shipments where id = w.ff_shipment_id;
    perform public.notify_user(w.tenant_id, w.assignee, 'work_due_soon', 'Due soon: ' || w.what, v_ref || ' · due ' || to_char(w.due_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI'), '/work');
    update public.work_items set due_soon_notified_at = now() where id = w.id; n := n + 1;
  end loop;
  for w in select * from public.work_items where status = 'Open' and due_at is not null and overdue_notified_at is null and due_at <= now() loop
    select ref into v_ref from public.ff_shipments where id = w.ff_shipment_id;
    perform public.notify_user(w.tenant_id, w.assignee, 'work_overdue', 'Overdue: ' || w.what, v_ref || ' was due ' || to_char(w.due_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI'), '/work');
    update public.work_items set overdue_notified_at = now() where id = w.id; n := n + 1;
  end loop;
  return n;
end $fn$;
revoke all on function public.work_tick() from public, anon, authenticated;
do $do$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'rks-work-tick';
    perform cron.schedule('rks-work-tick', '* * * * *', 'select public.work_tick()');
  end if;
end $do$;

------------------------------------------------------------ D. producers (RKS companies only; each makes a notification for the right people)
create or replace function public.tg_notify_approval() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
declare v_uid uuid;
begin
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'INSERT' and new.status = 'Pending' then
    perform public.notify_admins(new.tenant_id, 'approval_waiting', 'Approval waiting', coalesce(new.summary, new.entity_type) || ' · asked by ' || coalesce(new.requested_by, 'someone'), '/approvals');
  elsif tg_op = 'UPDATE' and old.status = 'Pending' and new.status in ('Approved', 'Rejected') then
    select p.id into v_uid from public.profiles p join public.memberships m on m.user_id = p.id and m.tenant_id = new.tenant_id where p.name = new.requested_by limit 1;
    if v_uid is not null then
      perform public.notify_user(new.tenant_id, v_uid, 'request_decided', 'Your request was ' || lower(new.status), coalesce(new.summary, new.entity_type) || case when new.status = 'Rejected' and new.reject_reason is not null then ' · ' || new.reject_reason else '' end, '/approvals');
    end if;
  end if;
  return new;
end $fn$;
drop trigger if exists zz_notify_approval on public.approvals;
create trigger zz_notify_approval after insert or update of status on public.approvals for each row execute function public.tg_notify_approval();

create or replace function public.tg_notify_member() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
declare v_t uuid; v_name text;
begin
  if tg_table_name = 'memberships' then
    if not public.is_rks_tenant(new.tenant_id) or new.role in ('customer', 'agent') then return new; end if;
    select name into v_name from public.profiles where id = new.user_id;
    perform public.notify_admins(new.tenant_id, 'member_joined', 'New member joined', coalesce(v_name, 'Someone') || ' as ' || new.role, '/admin/users');
  else
    if new.status = 'Suspended' and old.status is distinct from 'Suspended' then
      for v_t in select tenant_id from public.memberships where user_id = new.id loop
        perform public.notify_admins(v_t, 'member_suspended', 'Member suspended', coalesce(new.name, 'Someone') || ' was suspended', '/admin/users');
      end loop;
    end if;
  end if;
  return new;
end $fn$;
drop trigger if exists zz_notify_member_joined on public.memberships;
create trigger zz_notify_member_joined after insert on public.memberships for each row execute function public.tg_notify_member();
drop trigger if exists zz_notify_member_suspended on public.profiles;
create trigger zz_notify_member_suspended after update of status on public.profiles for each row execute function public.tg_notify_member();

create or replace function public.tg_notify_deleted() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
begin
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if tg_table_name = 'invoices' then
    if old.deleted_at is null and new.deleted_at is not null then perform public.notify_admins(new.tenant_id, 'record_deleted', 'Invoice deleted', coalesce(new.erp_ref, new.invoice_no, 'An invoice') || ' · ' || coalesce(new.delete_reason, 'no reason given'), '/accounts'); end if;
    if old.paid_at is null and new.paid_at is not null then perform public.notify_admins(new.tenant_id, 'payment_paid', 'Payment marked paid', coalesce(new.erp_ref, new.invoice_no, 'An invoice') || ' · ' || coalesce(new.party_name, ''), '/accounts'); end if;
  else
    if old.deleted_at is null and new.deleted_at is not null then perform public.notify_admins(new.tenant_id, 'record_deleted', 'Booking deleted', coalesce(new.ref, 'A booking'), '/freight'); end if;
  end if;
  return new;
end $fn$;
drop trigger if exists zz_notify_invoice on public.invoices;
create trigger zz_notify_invoice after update of deleted_at, paid_at on public.invoices for each row execute function public.tg_notify_deleted();
drop trigger if exists zz_notify_booking on public.ff_shipments;
create trigger zz_notify_booking after update of deleted_at on public.ff_shipments for each row execute function public.tg_notify_deleted();

create or replace function public.tg_notify_soa() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
declare v_agent text; v_month date;
begin
  if new.kind <> 'reopen' then return new; end if;
  select a.name, m.month into v_agent, v_month from public.soa_months m join public.agents a on a.id = m.agent_id where m.id = new.month_id;
  perform public.notify_admins(new.tenant_id, 'soa_reopened', 'SOA month reopened', coalesce(v_agent, 'An agent') || ' · ' || to_char(v_month, 'Mon YYYY') || ' · ' || coalesce(new.reason, ''), '/soa');
  return new;
end $fn$;
drop trigger if exists zz_notify_soa on public.soa_reopens;
create trigger zz_notify_soa after insert on public.soa_reopens for each row execute function public.tg_notify_soa();

create or replace function public.tg_notify_error() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
begin
  if new.tenant_id is null or not public.is_rks_tenant(new.tenant_id) then return new; end if;
  -- one alert per distinct message per 10 minutes, so a loop of errors does not flood the Admins
  if exists (select 1 from public.notifications where tenant_id = new.tenant_id and type = 'page_error' and title = left('Page error: ' || coalesce(new.message, ''), 120) and created_at > now() - interval '10 minutes') then return new; end if;
  perform public.notify_admins(new.tenant_id, 'page_error', left('Page error: ' || coalesce(new.message, ''), 120), coalesce(new.url, ''), '/admin/users');
  return new;
end $fn$;
drop trigger if exists zz_notify_error on public.client_errors;
create trigger zz_notify_error after insert on public.client_errors for each row execute function public.tg_notify_error();
