-- Cut-off reminders (spec v2): "Cut-off dates and reminders (SI, gate-in, VGM)
-- on the booking, with email reminders."
--
-- Once an hour, every live booking is checked. A cut-off that falls within the
-- next 48 hours (and has not passed) queues ONE reminder in the notification
-- outbox for the customer's portal logins and the company's operations staff.
-- reminder_log has a unique key on (booking, cut-off, due time), so a cut-off
-- is reminded once however many times the job runs, and a changed cut-off time
-- is a new reminder. Cancelled and voided bookings are skipped.
--
-- Like every notification here, this only writes rows. Nothing is sent until a
-- provider is connected.

create table if not exists public.reminder_log (
  booking_id uuid not null references public.bookings(id) on delete cascade,
  kind       text not null,
  due_at     timestamptz not null,
  queued_at  timestamptz not null default now(),
  primary key (booking_id, kind, due_at)
);

alter table public.reminder_log enable row level security;
-- No policies: only the function below touches it.

create or replace function public.enqueue_cutoff_reminders()
returns integer
language plpgsql security definer set search_path to 'public'
as $fn$
declare
  r        record;
  v_user   uuid;
  v_label  text;
  v_count  integer := 0;
begin
  for r in
    select b.id, b.tenant_id, b.booking_ref, b.booking_party_id, b.pod_agent_id,
           c.kind, c.due_at
      from public.bookings b
      cross join lateral (values
        ('SI cut-off',        b.planned_si_cutoff),
        ('VGM cut-off',       b.planned_vgm_cutoff),
        ('CY gate-in cut-off', b.planned_cy_cutoff),
        ('Gate close',        b.planned_gate_close)
      ) as c(kind, due_at)
     where c.due_at is not null
       and c.due_at > now()
       and c.due_at <= now() + interval '48 hours'
       and not coalesce(b.cancelled, false)
       and not coalesce(b.voided, false)
       and not exists (select 1 from public.reminder_log l
                        where l.booking_id = b.id and l.kind = c.kind and l.due_at = c.due_at)
  loop
    insert into public.reminder_log (booking_id, kind, due_at) values (r.id, r.kind, r.due_at)
    on conflict do nothing;
    if not found then
      continue;
    end if;
    v_label := r.kind || ' for ' || r.booking_ref || ' is ' || to_char(r.due_at at time zone 'Asia/Kolkata', 'DD Mon YYYY HH24:MI') || ' IST.';

    for v_user in
      select pa.user_id from public.portal_accounts pa
       where pa.tenant_id = r.tenant_id
         and ((pa.party_id is not null and pa.party_id::text = r.booking_party_id)
              or (pa.agent_id is not null and pa.agent_id = r.pod_agent_id))
      union
      select m.user_id from public.memberships m
       where m.tenant_id = r.tenant_id and m.role = 'ops'
    loop
      perform public.enqueue_notification(
        r.tenant_id, 'reminder.cutoff', v_user, 'Reminder: ' || r.kind || ' ' || r.booking_ref, 'Reminder: ' || v_label,
        'booking', r.id::text);
    end loop;
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$fn$;

revoke all on function public.enqueue_cutoff_reminders() from public, anon, authenticated;

-- Hourly. Created only where the scheduler extension can be enabled.
create extension if not exists pg_cron;

select cron.unschedule(jobid) from cron.job where jobname = 'cutoff-reminders';
select cron.schedule('cutoff-reminders', '0 * * * *', $cron$select public.enqueue_cutoff_reminders()$cron$);
