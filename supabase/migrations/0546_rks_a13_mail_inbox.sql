-- 0546 (RKS 10 Dec spec, A13): the mail inbox. Mails forwarded to system@rks-global.com are read over IMAP by a server job (to be switched on once Ameya has entered the mailbox
-- login himself; nothing here holds a password) and written here by the service role only. A mail whose subject holds a booking number is matched to that booking and
-- noted in its History; any other mail stays here as "Mail not matched", is raised on the Warning tab (A2) and is never dropped. People with the ticks below see and match mails.
create table if not exists public.rks_mail_inbox (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  message_id text not null,
  from_addr text, subject text, received_at timestamptz, body_text text,
  ff_shipment_id uuid references public.ff_shipments(id),
  matched boolean not null default false,
  dismissed boolean not null default false,
  attachments jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (tenant_id, message_id)
);
alter table public.rks_mail_inbox enable row level security;
drop policy if exists rks_mail_inbox_read on public.rks_mail_inbox;
create policy rks_mail_inbox_read on public.rks_mail_inbox for select to authenticated using (tenant_id = public.auth_tenant_id() and (public.is_admin() or public.can('mail.inbox.view')));
grant select on public.rks_mail_inbox to authenticated;
insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('mail.inbox.view', 'rks', 'Home', 'Mail inbox (forwarded mails and document reader): see', 'view', 'home.page.view', 2091),
  ('mail.inbox.use', 'rks', 'Home', 'Mail inbox: match a mail to a booking, read documents: do', 'use', 'mail.inbox.view', 2092)
on conflict (key) do nothing;

-- the server job calls this with the service role: it finds the booking by number in the subject and files the mail
create or replace function public.rks_mail_ingest(p_tenant uuid, p_message_id text, p_from text, p_subject text, p_received timestamptz, p_body text, p_attachments jsonb default '[]'::jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ff uuid; v_id uuid;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Only the mail job may call this.' using errcode = 'insufficient_privilege'; end if;
  select f.id into v_ff from public.ff_shipments f where f.tenant_id = p_tenant and f.deleted_at is null and position(upper(f.ref) in upper(coalesce(p_subject, ''))) > 0 order by length(f.ref) desc limit 1;
  insert into public.rks_mail_inbox (tenant_id, message_id, from_addr, subject, received_at, body_text, ff_shipment_id, matched, attachments)
  values (p_tenant, p_message_id, p_from, left(p_subject, 300), p_received, left(p_body, 20000), v_ff, v_ff is not null, coalesce(p_attachments, '[]'::jsonb))
  on conflict (tenant_id, message_id) do nothing returning id into v_id;
  if v_id is not null and v_ff is not null then
    insert into public.audit_log (tenant_id, table_name, record_id, action, new_data) values (p_tenant, 'ff_shipments', v_ff, 'UPDATE', jsonb_build_object('event', 'Mail attached', 'subject', left(p_subject, 200), 'from', p_from));
  end if;
  return v_id;
end $$;
revoke all on function public.rks_mail_ingest(uuid, text, text, text, timestamptz, text, jsonb) from public, anon, authenticated;

-- a person matches an unmatched mail to a booking by hand
create or replace function public.rks_mail_match(p_mail uuid, p_ff uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); m public.rks_mail_inbox%rowtype;
begin
  if v_t is null or not (public.is_admin() or public.can('mail.inbox.use')) then raise exception 'You do not have the tick for the mail inbox.' using errcode = 'insufficient_privilege'; end if;
  select * into m from public.rks_mail_inbox where id = p_mail and tenant_id = v_t;
  if not found then raise exception 'Mail not found'; end if;
  if not exists (select 1 from public.ff_shipments f where f.id = p_ff and f.tenant_id = v_t and f.deleted_at is null) then raise exception 'Booking not found'; end if;
  update public.rks_mail_inbox set ff_shipment_id = p_ff, matched = true where id = p_mail;
  insert into public.audit_log (tenant_id, table_name, record_id, action, new_data, actor_id) values (v_t, 'ff_shipments', p_ff, 'UPDATE', jsonb_build_object('event', 'Mail attached by hand', 'subject', left(m.subject, 200)), auth.uid());
end $$;
revoke all on function public.rks_mail_match(uuid, uuid) from public, anon;
grant execute on function public.rks_mail_match(uuid, uuid) to authenticated;

-- an unmatched mail is raised on the Warning tab (A2) until it is matched
do $fix$ declare d text := pg_get_functiondef('public.rks_warnings'::regproc);
begin
  if position('mail_not_matched' in d) = 0 then
    execute replace(d, E'  union all\n  select ''fx_rate''', E'  union all\n  select ''mail_not_matched'', null::uuid, null::text, ''Mail not matched: '' || coalesce(left(m.subject, 80), ''(no subject)''), ''inbox'' from public.rks_mail_inbox m where m.tenant_id = public.auth_tenant_id() and not m.matched and not m.dismissed and (public.is_admin() or public.can(''mail.inbox.view''))\n  union all\n  select ''fx_rate''');
  end if;
end $fix$;
