-- 4072 (kr/136, siddharth, 31 Dec 2026). Fedrex only: which pages a staff member has.
-- 1. DSR and Finance are pages with a tick of their own. Until now they came with Job orders and Billing. Everyone who has the page today keeps it, except Finance for the two new logins ("dsr is ok for them just not finance and control").
-- 2. "They can still add to masters from the access we give them within the job orders": adding a customer or a vendor needs the Masters: add tick and Job orders, no longer the Masters page under Control.
-- Who may see the figures does not change: the tables follow the same ticks as before.
-- After 4071. Undo: 4072_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $once$ begin
  if exists (select 1 from public._functions_before where migration = 4072) then raise exception '4072 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4071) then raise exception 'Run 4071 first. Nothing was changed.'; end if;
end $once$;

insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('cfs.dsr.view', 'fedrex', 'Job orders', 'DSR page: see', 'view', null, 2016),
  ('cfs.finance.view', 'fedrex', 'Billing', 'Finance page: see (money)', 'view', null, 2069);
update public.access_catalogue set requires = 'cfs.jo.view', label = 'Masters: add from a job order or an invoice, edit customers, vendors and lists' where key = 'cfs.masters.use' and company = 'fedrex';

insert into public.cfs_access_presets (preset, key)
select distinct p.preset, 'cfs.dsr.view' from public.cfs_access_presets p where p.key in ('cfs.jo.view', 'cfs.reports.view')
union select distinct p.preset, 'cfs.finance.view' from public.cfs_access_presets p where p.key in ('cfs.invoices.view', 'cfs.bills.view', 'cfs.bank.view');
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select g.tenant_id, g.user_id, n.key, '4072: has the page today'
  from public.access_grants g
  join (values ('cfs.dsr.view', array['cfs.jo.view', 'cfs.reports.view']), ('cfs.finance.view', array['cfs.invoices.view', 'cfs.bills.view', 'cfs.bank.view'])) n(key, had) on g.key = any (n.had)
 where not (n.key = 'cfs.finance.view' and g.user_id in ('300abf9b-935e-4297-bfdc-b0bf976be55d', '8151e984-5aac-4ed2-87bd-2929cdb44783')) -- the two new logins: no Finance
 group by 1, 2, 3;

insert into public._functions_before (migration, signature, body) values (4072, '(done)', 'select 1');
notify pgrst, 'reload schema';
