-- 0655 (W4a, money exits part 1): notifications, their realtime channel and queued emails carry no money for anyone who may not see it.
-- Every bell row and every queued email is made by a server function, so one trigger on each table covers all of them, and the row Realtime sends
-- is the stored (already cut) row. RKS only: Kinetic and Fedrex rows are untouched. Not applied by DEV 25: DEV 24 proves it (see 0655_0657_proof.sql) and applies it.
-- No begin/commit here on purpose, so the proof can wrap it and roll back.

-- True for a company Admin, looked at for ANY person (money_visible() only looks at the signed-in one). Later: also a 'see' grant on a money line.
create or replace function public.money_visible_for(p_user uuid, p_company uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.memberships m join public.profiles p on p.id = m.user_id
                  where m.user_id = p_user and m.tenant_id = p_company and m.role = 'admin' and p.status = 'Active')
$$;
revoke all on function public.money_visible_for(uuid, uuid) from public, anon, authenticated;

-- Replaces an amount written in words ("USD 1,250", "Rs. 84,000", "1250 USD", "₹5,000") with "Admin only".
create or replace function public.scrub_money_text(p text) returns text
language sql immutable set search_path to 'public' as $$
  select regexp_replace(
           regexp_replace(coalesce(p, ''), '(USD|INR|EUR|AED|GBP|SGD|Rs\.?|\$|€|£|₹)\s?[0-9][0-9,]*(\.[0-9]+)?', 'Admin only', 'gi'),
           '[0-9][0-9,]*(\.[0-9]+)?\s?(USD|INR|EUR|AED|GBP|SGD)\M', 'Admin only', 'gi')
$$;

create or replace function public.tg_notification_no_money() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.is_rks_tenant(new.tenant_id) and not public.money_visible_for(new.user_id, new.tenant_id) then
    new.title := public.scrub_money_text(new.title);
    new.body := case when new.body is null then null else public.scrub_money_text(new.body) end;
  end if;
  return new;
end $$;
drop trigger if exists notifications_no_money on public.notifications;
create trigger notifications_no_money before insert or update of title, body on public.notifications for each row execute function public.tg_notification_no_money();

create or replace function public.tg_outbox_no_money() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.recipient_user is not null and public.is_rks_tenant(new.tenant_id) and not public.money_visible_for(new.recipient_user, new.tenant_id) then
    new.subject := public.scrub_money_text(new.subject);
    new.body := public.scrub_money_text(new.body);
  end if;
  return new;
end $$;
drop trigger if exists outbox_no_money on public.notification_outbox;
create trigger outbox_no_money before insert or update of subject, body on public.notification_outbox for each row execute function public.tg_outbox_no_money();
