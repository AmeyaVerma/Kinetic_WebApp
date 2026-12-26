-- 0283 Access A6: Reports run on can(key) (RKS). Kinetic keeps its old checks until its own switch.
-- Most report screens are built in the browser from rows that other areas already protect (bookings A3, invoices A4, agents A5), so the database already
-- refuses the underlying data. What is reports-only on the server is moved to keys here: Gross profit by shipment, the costing review list, open exceptions.
-- A download is built in the browser from rows the person can already see, so the server cannot tell it from a view; the screens hide the export button by its key.
-- Apply as ONE transaction through execute_sql. Needs 0280 (acc_gate helpers).
begin;

create or replace function public._a6_patch(p_fn regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text; v_n int;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
  if v_n <> 1 then raise exception 'A6 patch: % matches in % for [%]', v_n, p_fn, left(p_old, 80); end if;
  execute regexp_replace(v_def, v_pat, replace(p_new, '\', '\\'));
end $$;

-- Gross profit report data (Admin only today)
select public._a6_patch('public.profit_by_shipment()'::regprocedure,
  $p$where public.auth_role() = 'admin' and f.tenant_id = public.auth_tenant_id()$p$,
  $p$where public.acc_gate('rep.gp.view', public.auth_role() = 'admin') and f.tenant_id = public.auth_tenant_id()$p$);

-- Costing reviews: who may read them
drop policy if exists "reports roles read costing reviews" on public.costing_reviews;
create policy "reports roles read costing reviews" on public.costing_reviews for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.costing.view','rep.gp.view'], public.has_tab('reports'))));

-- Open exceptions (the report and the booking's own list)
drop policy if exists "read ff exceptions" on public.ff_exceptions;
create policy "read ff exceptions" on public.ff_exceptions for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.overview.view','rb.shipment.view','tracker.page.view','rep.exceptions.view','bookings.list.view'], public.has_any_tab(array['freight','tracker']))));

-- Staff who could open the exceptions report through the Freight/Tracker tabs keep it (A1 copy missed this key)
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select m.tenant_id, m.user_id, 'rep.exceptions.view', 'A6: matched to what the old code allowed'
  from public.memberships m join public.tenants t on t.id = m.tenant_id and t.name ilike 'rks%'
 where m.role <> 'admin' and m.user_id in ('0137b53c-1264-43df-82ca-938a564fc977','8b16fab2-7df4-442e-adf7-4275c75bc2cd','be7d3715-3883-4584-82d2-323e96d64cc8')
on conflict (tenant_id, user_id, key) do nothing;

drop function public._a6_patch(regprocedure, text, text);

commit;
