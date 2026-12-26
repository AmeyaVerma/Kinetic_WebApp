-- A second run stops here and changes nothing; 3637_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3637 and signature = '(done)') then raise exception '3637 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3637 (last of this package): what 3622 to 3636 prepared is switched on for Kinetic. Each switch can be set back to false alone; undo sets all six back.
--  salary              staff salary screen like RKS, Admins only, and the MIS reads the salary runs
--  report_problem      Report a problem, and "Send this to Ameya" in error messages
--  mail_needs_sender   no mail is queued while no mailbox is connected (sign-in codes are not touched)
--  credit_limit_off    a typed credit limit stops nobody
--  comment_tick        writing a comment on a freight booking needs its tick
--  portal_money_roles  on the portal only Admin and Accounts logins see invoices and amounts
-- Mail that already waits at Kinetic goes to Expired, so that a mailbox connected later does not send old mail. It is counted first, kept as it was in _kept_3637, never deleted.
insert into public.kl_settings (tenant_id, key, value) select t.id, k, 'true' from public.tenants t, unnest(array['salary', 'report_problem', 'mail_needs_sender', 'credit_limit_off', 'comment_tick', 'portal_money_roles']) k
 where t.company_kind = 'kinetic' on conflict (tenant_id, key) do update set value = 'true', updated_at = now();

create table if not exists public._kept_3637 (id uuid primary key, was text, at timestamptz not null default now());
alter table public._kept_3637 enable row level security; revoke all on public._kept_3637 from anon, authenticated;
do $m$ declare n int; begin
  insert into public._kept_3637 (id, was) select o.id, o.last_error from public.notification_outbox o join public.tenants t on t.id = o.tenant_id and t.company_kind = 'kinetic'
   where o.channel = 'email' and o.status = 'Queued' and o.event_type <> 'otp' on conflict (id) do nothing;
  get diagnostics n = row_count;
  update public.notification_outbox o set status = 'Expired', last_error = 'No email sender was connected (3637)' from public._kept_3637 k where o.id = k.id and o.status = 'Queued';
  raise notice 'Kinetic mail that waited and is now Expired: %', n;
end $m$;

insert into public._functions_before (migration, signature, body) values (3637, '(done)', 'select 1');
notify pgrst, 'reload schema';
