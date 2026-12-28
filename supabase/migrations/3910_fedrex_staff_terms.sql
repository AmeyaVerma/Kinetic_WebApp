do $once$ begin if exists (select 1 from public._functions_before where migration = 3910 and signature = '(done)') then raise exception '3910 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3910 (Siddharth, 28 Dec 2026: Fedrex staff accept terms at their next sign-in; each tick is kept):
--  1. the staff terms of Fedrex, version 1: the text approved for all companies, with the name Fedrex Terminals. Asking, keeping and the Admin list are those of 4010;
--  2. cfs_data_requests_remind: the shared morning reminder of data requests (4008) reaches RKS and Kinetic only, so Fedrex Admins get their own.
insert into public.staff_terms (tenant_id, no, body, hash, set_by_name)
select t.id, 1, x.body, encode(sha256(convert_to(x.body, 'UTF8')), 'hex'), 'Approved by Siddharth Singh'
from public.tenants t cross join (select $terms$ShippingDesk: staff terms of use

By signing in, you agree to the following:

1. Your login is yours alone. Don't share your username, password or sign-in code, or let anyone work under your login. You're responsible for everything done under it.

2. Work use only. Use ShippingDesk only for Fedrex Terminals' work, and only for the parts your role allows. Don't try to open screens, records or companies you haven't been given access to.

3. Confidential information. Customer, agent, vendor, rate, invoice, shipment and staff information is confidential. Don't copy, download, photograph, forward or share it outside Fedrex Terminals, except as your work requires (for example sending documents to the customer or the shipping line on a shipment).

4. Personal data. Handle people's names, phone numbers, emails, KYC papers and staff records carefully and only for the purpose they were given. Follow Fedrex Terminals' privacy policy.

5. Accuracy. Enter data truthfully and correctly. Don't change, back-date or delete records to hide a mistake. Correct it and add a note.

6. Everything is recorded. Sign-ins, changes, downloads and approvals are logged with your name and time, and may be reviewed.

7. Report problems at once. Tell your manager and the Admin immediately if you suspect your login is compromised, you see data you shouldn't, you sent something to the wrong person, or you notice anything unusual.

8. Devices. Don't sign in on shared or public computers without signing out afterwards. Lock your screen when you step away.

9. Leaving or changing role. Access is removed or changed when your job changes or ends. Confidentiality continues after you leave.

10. Breaking these terms can lead to loss of access and disciplinary action under your employment terms, and where the law applies, further action.

11. Changes. These terms may be updated. You'll be asked to accept the new version at your next sign-in.$terms$::text as body) x
where t.portal_code = 'fedrex' and not exists (select 1 from public.staff_terms s where s.tenant_id = t.id);

create function public.cfs_data_requests_remind() returns int language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := (select id from public.tenants where portal_code = 'fedrex'); v_today date := (now() at time zone 'Asia/Kolkata')::date; c int; late int; m record; n int := 0;
begin
  if v_t is null or public.ff_rules_tenant(v_t) then return 0; end if; -- then the shared reminder reaches them
  select count(*), count(*) filter (where due_on < v_today) into c, late from public.data_requests where tenant_id = v_t and status = 'Open' and due_on <= v_today + 7;
  if c = 0 then return 0; end if;
  for m in select user_id from public.memberships where tenant_id = v_t and role = 'admin' loop
    perform public.notify_user(v_t, m.user_id, 'data_request', c || ' data request' || case when c > 1 then 's' else '' end || ' to answer' || case when late > 0 then ', ' || late || ' late' else '' end, 'Each is answered within 30 days.', '/cfs/settings?tab=requests');
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.cfs_data_requests_remind() from public, anon, authenticated;
do $do$ begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then perform cron.schedule('cfs-data-requests-due', '11 4 * * *', 'select public.cfs_data_requests_remind()'); end if;
end $do$;
insert into public._functions_before (migration, signature, body) values (3910, '(done)', 'select 1');
notify pgrst, 'reload schema';
