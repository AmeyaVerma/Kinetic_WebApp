-- A second run stops here and changes nothing; 3625_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3625 and signature = '(done)') then raise exception '3625 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3625 (A4: Y21, S17): the salary screen of RKS opens at Kinetic, behind the switch salary. The same tables, each row with its company; the one gate rks_salary_ok says who.
-- RKS: Admins and the HR box, as before. Kinetic: Admins only. The two HR boxes are locked for its staff (admin_only), so nobody gets salaries by a tick until the
-- owner names somebody; the old boxes hr.compensation and hr.payroll never opened these tables and still do not.
-- The MIS reads one source per company: the salary runs where the switch is on, the old payroll register where it is not.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
select pg_temp.swap(3625, 'public.rks_salary_ok(uuid)', $a$public.is_rks_tenant(p_tenant) and$a$, $b$public.feature_on(p_tenant, 'salary') and$b$);
select pg_temp.swap(3625, 'public._mis_salaries(uuid,date)', $a$public.is_rks_tenant(p_tenant) and$a$, $b$public.feature_on(p_tenant, 'salary') and$b$);
select pg_temp.swap(3625, 'public._mis_salaries(uuid,date)', $a$public.kl_tenant(p_tenant) and$a$, $b$public.kl_tenant(p_tenant) and not public.feature_on(p_tenant, 'salary') and$b$);
insert into public.access_items (key, company_id, parent_key, label, page, kind, admin_only, money, needs, sort)
select i.key, k.id, i.parent_key, i.label, i.page, i.kind, true, i.money, i.needs, i.sort
  from public.access_items i join public.tenants r on r.id = i.company_id and r.company_kind = 'rks' join public.tenants k on k.company_kind = 'kinetic'
 where i.key in ('hr.rks.view', 'hr.rks.use')
on conflict (company_id, key) do nothing;

insert into public._functions_before (migration, signature, body) values (3625, '(done)', 'select 1');
notify pgrst, 'reload schema';
