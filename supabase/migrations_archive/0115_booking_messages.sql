-- Messages on each booking (spec v2): "so questions stay in the system.
-- Internal staff notes stay hidden from portal users."
--
-- One thread per booking. A message is either visible to the portal (the
-- customer or agent on that booking) or an internal staff note. The split is
-- enforced by row-level security, not by the screen: a portal account's query
-- for messages simply does not return internal notes, and a portal account
-- cannot write one.

create table if not exists public.booking_messages (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null default public.default_tenant_id() references public.tenants(id),
  booking_id  uuid not null references public.bookings(id) on delete cascade,
  author_user uuid not null,
  author_name text,
  from_portal boolean not null default false,
  internal    boolean not null default false,
  body        text not null check (length(trim(body)) between 1 and 4000),
  created_at  timestamptz not null default now(),
  check (not (from_portal and internal))
);

create index if not exists booking_messages_booking_idx on public.booking_messages (booking_id, created_at);

alter table public.booking_messages enable row level security;

drop policy if exists "portal reads shared messages" on public.booking_messages;
create policy "portal reads shared messages" on public.booking_messages for select to authenticated
  using (not internal and public.portal_kind() is not null and public.portal_can_see_booking(booking_id));

drop policy if exists "portal writes messages" on public.booking_messages;
create policy "portal writes messages" on public.booking_messages for insert to authenticated
  with check (
    author_user = auth.uid() and from_portal and not internal
    and public.portal_kind() is not null and public.portal_can_see_booking(booking_id)
  );

drop policy if exists "staff reads messages" on public.booking_messages;
create policy "staff reads messages" on public.booking_messages for select to authenticated
  using (tenant_id = public.auth_tenant_id() and public.is_staff());

drop policy if exists "staff writes messages" on public.booking_messages;
create policy "staff writes messages" on public.booking_messages for insert to authenticated
  with check (
    author_user = auth.uid() and not from_portal
    and tenant_id = public.auth_tenant_id() and public.is_staff()
    and exists (select 1 from public.bookings b where b.id = booking_id and b.tenant_id = public.auth_tenant_id())
  );

-- Fill in the author's name from their profile, never from the browser.
create or replace function public.booking_messages_before_insert()
returns trigger
language plpgsql security definer set search_path to 'public'
as $fn$
begin
  new.author_name := coalesce((select name from public.profiles where id = new.author_user), 'User');
  return new;
end
$fn$;
drop trigger if exists booking_messages_before on public.booking_messages;
create trigger booking_messages_before
before insert on public.booking_messages
for each row execute function public.booking_messages_before_insert();

-- Tell the other side. A portal message goes to the Admins and Approvers; a
-- shared staff message goes to the portal logins on that booking (the booking
-- party's customer logins and the POD agent's). Internal notes notify no one.
create or replace function public.notify_booking_message()
returns trigger
language plpgsql security definer set search_path to 'public'
as $fn$
declare
  v_b   public.bookings%rowtype;
  v_user uuid;
begin
  if new.internal then
    return new;
  end if;
  select * into v_b from public.bookings where id = new.booking_id;

  if new.from_portal then
    perform public.notify_decision_makers(
      new.tenant_id, 'staff.booking_message', 'New message on ' || v_b.booking_ref,
      new.author_name || ' wrote on ' || v_b.booking_ref || ': ' || left(new.body, 140),
      'booking_message', new.id::text);
  else
    for v_user in
      select pa.user_id from public.portal_accounts pa
       where pa.tenant_id = new.tenant_id
         and ((pa.party_id is not null and pa.party_id::text = v_b.booking_party_id)
              or (pa.agent_id is not null and pa.agent_id = v_b.pod_agent_id))
    loop
      perform public.enqueue_notification(
        new.tenant_id, 'booking_message', v_user, 'New message on ' || v_b.booking_ref,
        'Kinetic wrote on ' || v_b.booking_ref || ': ' || left(new.body, 140),
        'booking_message', new.id::text);
    end loop;
  end if;
  return new;
end
$fn$;
drop trigger if exists booking_messages_notify on public.booking_messages;
create trigger booking_messages_notify
after insert on public.booking_messages
for each row execute function public.notify_booking_message();
