-- name: 0280_proof
-- Rolled back. 8 Dec result: compared=306 differences=1 (Sudarshan: a direct edit of a booking is refused with an error instead of silently changing 0 rows; same outcome). Admin sees all 43 bookings and holds every rb.* key.
begin;
-- name: 0280_harness (proof only, rolled back): simulate the two staff who cannot sign in yet as active
create or replace function public.data_use_pending(p_uid uuid, p_version text default 'v1') returns boolean language sql stable as $$ select false $$;
update public.profiles set status = 'Active' where id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd';
create or replace function pg_temp.a3_gates() returns jsonb language sql as $g$ select $j$[
["rb.documents.upload.use","public.auth_role() in ('admin','ops','documentation')"],
["rb.documents.approve_file.use","public.auth_role() in ('admin','documentation')"],
["rb.documents.remove.use","public.auth_role() = 'admin'"],
["rb.documents.generate.use","public.auth_role() in ('admin','documentation')"],
["rb.documents.issue.use","public.auth_role() in ('admin','documentation')"],
["rb.documents.share_portal.use","public.auth_role() in ('admin','documentation')"],
["rb.documents.check_bl.use","public.has_tab_edit('documents')"],
["rb.lifecycle.use","public.auth_role() in ('admin','ops','documentation')"],
["rb.lifecycle.untick.use","public.auth_role() in ('admin','documentation')"],
["rb.lifecycle.skip.use","public.auth_role() in ('admin','ops','documentation')"],
["rb.lifecycle.container_dates.use","public.auth_role() in ('admin','ops','documentation')"],
["rb.exceptions.use","public.auth_role() in ('admin','ops','documentation')"],
["rb.hold.use","public.auth_role() in ('admin','ops','documentation','sales','finance','management')"],
["rb.cancel.use","public.auth_role() in ('admin','ops','documentation')"],
["rb.close.use","public.has_tab_edit('freight')"],
["rb.discount_request.use","public.can_write_ff()"],
["rb.unlock.use","public.auth_role() = 'admin'"],
["rb.costing.use","public.has_tab('reports')"],
["rb.rates.agent.use","public.has_sensitive('rates_agent', true)"],
["rb.rates.agent.view","public.has_sensitive('rates_agent')"],
["rb.lifecycle.invoice_steps.view","public.has_sensitive('lifecycle_invoice_steps')"],
["rb.documents.print_identity.use","public.has_sensitive('print_identity')"],
["rb.job_order.send.use","public.auth_role() in ('admin','ops','documentation')"],
["rb.job_order.mails.view","public.auth_role() in ('admin','ops','documentation')"],
["rb.history.view","public.auth_role() = 'admin'"],
["dsr.import.view","public.auth_role() in ('admin','ops','documentation','sales','finance','management')"],
["dsr.export.view","public.auth_role() in ('admin','ops','documentation','sales','finance','management')"],
["dsr.sheets.view","public.auth_role() in ('admin','ops','documentation','sales','finance','management')"],
["rb.shipment.use","public.has_tab_edit('freight') and (public.can_write_ff() or public.auth_role() = 'documentation')"],
["bookings.new.use","public.has_tab_edit('freight') and (public.can_write_ff() or public.auth_role() = 'documentation')"],
["rb.container.use","public.has_tab_edit('containers') and public.auth_role() in ('admin','ops','sales','documentation')"],
["rb.container.view","public.can_read_ff() and public.has_tab('containers') and public.has_any_tab('{freight,tracker,accounts,rks_agents}')"],
["rb.rates.use","public.has_tab_edit('rates') and public.auth_role() in ('admin','ops','sales','documentation')"],
["rb.rates.view","public.can_read_ff() and public.has_tab('rates') and public.has_any_tab('{freight,accounts}')"],
["rb.documents.view","public.can_read_ff() and public.has_tab('documents')"],
["rb.documents.use","public.has_tab_edit('documents') and (public.can_write_ff() or public.can_write_documents())"],
["rb.lifecycle.view","public.can_read_ff() and public.has_tab('lifecycle')"],
["rb.overview.view","public.can_read_ff() and public.has_any_tab('{freight,tracker,accounts,rks_agents,customers}')"],
["bookings.list.view","public.can_read_ff() and public.has_any_tab('{freight,tracker,accounts,rks_agents,customers}')"],
["rb.shipment.view","public.can_read_ff() and public.has_any_tab('{freight,tracker,accounts,rks_agents,customers}')"]
]$j$::jsonb $g$;

create or replace function pg_temp.a3_snap() returns jsonb language plpgsql as $f$
declare res jsonb := '{}'::jsonb; t text; n bigint; v boolean; g record; u record; q text; st text; ff uuid; mode_after boolean := coalesce(current_setting('a3.after', true), '') = '1'; gates jsonb := pg_temp.a3_gates();
 tabs text[] := array['ff_shipments','ff_containers','ff_container_activity_marks','ff_legs','ff_lifecycle_ticks','ff_step_dates','ff_rate_lines','ff_rate_costs','ff_agent_rates','ff_agent_rates_audit','ff_rate_audit','ff_documents','ff_doc_files','ff_doc_drafts','ff_mails','ff_reuse_history'];
 wtabs text[] := array['ff_shipments','ff_containers','ff_rate_lines','ff_rate_costs','ff_documents','ff_lifecycle_ticks','ff_container_activity_marks'];
 probes text[] := array[
  $q$select public.add_ff_doc_file(FF,'CAN','bad','n',1,'application/pdf')$q$, $q$select public.approve_ff_doc_file(GN,true)$q$, $q$select public.delete_ff_doc_file(GN,'x')$q$,
  $q$select public.discard_ff_doc_draft(FF,'CAN')$q$, $q$select public.save_ff_doc_draft(FF,'CAN','{}'::jsonb)$q$, $q$select public.issue_ff_document(FF,'CAN','x',0,'{}'::jsonb,'p','n',1)$q$,
  $q$select public.set_ff_doc_portal(GN,true)$q$, $q$select public.confirm_bl_check(GN,'x')$q$, $q$select public.save_bl_check(GN,'{}'::jsonb,'text')$q$, $q$select public.record_bl_label('a','bl_no','x')$q$,
  $q$select public.save_ff_step(FF,'ZZ',current_date,null,0,null)$q$, $q$select public.tick_ff_step(FF,GN,current_date,null)$q$, $q$select public.untick_ff_step(GN,'x')$q$,
  $q$select public.undo_ff_tick(FF,GN)$q$, $q$select public.skip_ff_step(FF,GN,'x')$q$, $q$select public.set_ff_container_dates(FF,'picked_up_on','[]'::jsonb)$q$,
  $q$select public.raise_ff_exception(FF,'x','x',null,null)$q$, $q$select public.close_ff_exception(GN,'x')$q$, $q$select public.set_ff_flag(FF,'hold','')$q$, $q$select public.set_ff_flag(FF,'uncancel','x')$q$,
  $q$select public.request_booking_close(FF,'x')$q$, $q$select public.reclose_booking(FF)$q$, $q$select public.request_discount(FF,1,'x')$q$, $q$select public.unlock_booking(FF,'x')$q$,
  $q$select public.relock_booking(FF)$q$, $q$select public.review_costing(FF,'x')$q$, $q$select public.save_agent_rates(FF,'[]'::jsonb,'x')$q$, $q$select public.agent_rates_context(FF)$q$,
  $q$select public.ff_payment_summary(FF)$q$, $q$select public.print_identity()$q$, $q$select public.job_order_status(FF)$q$, $q$select public.record_history('ff_shipments',FF)$q$,
  $q$select public.dsr_import_rows()$q$, $q$select public.dsr_export_rows()$q$, $q$select public.dsr_sheet_customers()$q$, $q$select public.dsr_customer_sheet('x')$q$,
  $q$select public.ff_steps_for(FF)$q$, $q$select public.ff_step_eff(FF)$q$, $q$select public.can_tick_lifecycle()$q$];
 i int;
begin
  select s.id into ff from public.ff_shipments s where s.deleted_at is null limit 1;
  for u in select m.user_id, p.name from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants tt on tt.id = m.tenant_id where tt.name ilike 'rks%' and m.role not in ('customer','agent','admin') loop
    perform set_config('request.jwt.claims', json_build_object('sub', u.user_id, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    foreach t in array tabs loop
      execute format('select count(*) from public.%I', t) into n;
      res := res || jsonb_build_object(u.name || '|count|' || t, n);
    end loop;
    for g in select e.ord, e.val ->> 0 as k, e.val ->> 1 as legacy from jsonb_array_elements(gates) with ordinality e(val, ord) loop
      if mode_after then execute 'select public.can(' || quote_literal(g.k) || ')' into v;
      else execute 'select coalesce(' || g.legacy || ', false)' into v; end if;
      res := res || jsonb_build_object(u.name || '|gate|' || lpad(g.ord::text, 2, '0') || '|' || g.k, coalesce(v, false));
    end loop;
    foreach t in array wtabs loop
      begin
        execute format('update public.%I set id = id where id = (select id from public.%I limit 1)', t, t);
        get diagnostics n = row_count;
        st := case when n > 0 then 'writes' else 'no rows' end;
        raise exception 'probe' using errcode = 'P0099';
      exception when others then
        if sqlstate <> 'P0099' then st := 'denied ' || sqlstate; end if;
      end;
      res := res || jsonb_build_object(u.name || '|write|' || t, st);
    end loop;
    for i in 1 .. array_length(probes, 1) loop
      q := replace(replace(probes[i], 'FF', quote_literal(ff) || '::uuid'), 'GN', quote_literal(gen_random_uuid()) || '::uuid');
      begin
        execute q;
        st := 'ran';
        raise exception 'probe' using errcode = 'P0099';
      exception when others then
        st := case sqlstate when 'P0099' then 'passed' when '42501' then 'denied' else 'passed gate (' || sqlstate || ')' end;
      end;
      res := res || jsonb_build_object(u.name || '|rpc|' || lpad(i::text, 2, '0') || '|' || substr(probes[i], 15, 28), st);
    end loop;
    execute 'reset role';
  end loop;
  return res;
end $f$;
select set_config('a3.before', pg_temp.a3_snap()::text, true);

-- 0280 Access A3: the booking area runs on can(key) (RKS). Kinetic keeps its old checks until its own switch.
-- Covers: bookings list/page, Shipment details, Container info, Lifecycle (+ invoice steps), Rates (customer / agent / profit), Documents, Job order,
-- Comments, History, DSR. Tables, functions, triggers; the per-person access that the old code really gave is kept (see section 7).
-- Apply as ONE transaction through execute_sql.

-- ───────── 1. helpers ─────────
-- RKS: the answer is can(key). Any other company: the old answer passed in (p_legacy), unchanged.
create or replace function public.acc_gate(p_key text, p_legacy boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select case when public.ff_rules_tenant(public.auth_tenant_id()) then public.can(p_key) else coalesce(p_legacy, false) end
$$;
create or replace function public.acc_gate_any(p_keys text[], p_legacy boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select case when public.ff_rules_tenant(public.auth_tenant_id()) then exists (select 1 from unnest(p_keys) k where public.can(k)) else coalesce(p_legacy, false) end
$$;
revoke all on function public.acc_gate(text, boolean), public.acc_gate_any(text[], boolean) from public, anon;
grant execute on function public.acc_gate(text, boolean), public.acc_gate_any(text[], boolean) to authenticated;

-- Replaces the tab-edit trigger on the booking tables: an RKS person needs the named key to change the table. p_insert_key is used for new rows.
create or replace function public.guard_key_edit() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_row jsonb := to_jsonb(coalesce(new, old)); v_ten uuid; v_key text := tg_argv[0]; v_ins text := case when tg_nargs > 1 then tg_argv[1] else null end;
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then return coalesce(new, old); end if;
  if coalesce(current_setting('app.lifecycle_apply', true), '') = '1' or coalesce(current_setting('app.container_totals', true), '') = '1'
     or coalesce(current_setting('app.key_change', true), '') = '1' or coalesce(current_setting('app.master_change_apply', true), '') = '1'
     or coalesce(current_setting('app.ff_flag', true), '') = '1' or coalesce(current_setting('app.booking_close', true), '') = '1'
     or coalesce(current_setting('app.unlock_fn', true), '') = '1' or coalesce(current_setting('app.discount_apply', true), '') = '1' then
    return coalesce(new, old);
  end if;
  v_ten := coalesce(nullif(v_row ->> 'tenant_id', '')::uuid, public.auth_tenant_id());
  if not public.ff_rules_tenant(v_ten) then return coalesce(new, old); end if;
  if public.can(v_key) then return coalesce(new, old); end if;
  if tg_op = 'INSERT' and v_ins is not null and public.can(v_ins) then return new; end if;
  raise exception 'You do not have access to change this. Ask an Admin to tick it for you.' using errcode = 'insufficient_privilege';
end $$;

-- Patches one function: finds `old` (spaces in it match any run of whitespace), must be found exactly once, writes `new`.
create or replace function public._a3_patch(p_fn regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text; v_n int;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
  if v_n <> 1 then raise exception 'A3 patch: % matches in % for [%]', v_n, p_fn, left(p_old, 80); end if;
  execute regexp_replace(v_def, v_pat, replace(p_new, '\', '\\'));
end $$;

-- ───────── 2. tables (RKS rows by can(key); other companies keep the old test) ─────────
-- ff_shipments
drop policy if exists "rks_tab_select" on public.ff_shipments;
drop policy if exists "read ff_shipments" on public.ff_shipments;
create policy "read ff_shipments" on public.ff_shipments for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and deleted_at is null and (select public.acc_gate_any(array['bookings.list.view','rb.overview.view','rb.shipment.view','tracker.page.view','detention.page.view','acc.invoices.view','rb.invoicing.view','agents.profile.view','agents.reports.view','cust.shipments.view','cust.profile.view','dsr.import.view','dsr.export.view','dsr.sheets.view'], public.can_read_ff())));
drop policy if exists "write ff_shipments" on public.ff_shipments;
create policy "write ff_shipments" on public.ff_shipments for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and deleted_at is null and (select public.acc_gate_any(array['bookings.new.use','rb.shipment.use','rb.hold.use','rb.close.use','rb.cancel.use','rb.flags.use','rb.exceptions.use','rb.reuse.use','rb.copy.use','rb.lifecycle.use','rb.container.use','rb.documents.use','rb.request_resume.use','rb.request_edit_closed.use','rb.discount_request.use','rb.rates.use'], public.can_write_ff() or public.auth_role() = 'documentation')))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['bookings.new.use','rb.shipment.use','rb.hold.use','rb.close.use','rb.cancel.use','rb.flags.use','rb.exceptions.use','rb.reuse.use','rb.copy.use','rb.lifecycle.use','rb.container.use','rb.documents.use','rb.request_resume.use','rb.request_edit_closed.use','rb.discount_request.use','rb.rates.use'], public.can_write_ff() or public.auth_role() = 'documentation')));
drop trigger if exists a0_guard_tab_edit on public.ff_shipments;
create trigger a0_guard_tab_edit before insert or update or delete on public.ff_shipments for each row execute function public.guard_key_edit('rb.shipment.use', 'bookings.new.use');

-- ff_containers and container marks
drop policy if exists "rks tab containers" on public.ff_containers;
drop policy if exists "rks_tab_select" on public.ff_containers;
drop policy if exists "read ff containers" on public.ff_containers;
create policy "read ff containers" on public.ff_containers for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.container.view','tracker.page.view','detention.page.view','dsr.import.view','dsr.export.view','dsr.sheets.view'], public.can_read_ff())));
drop policy if exists "write ff containers" on public.ff_containers;
create policy "write ff containers" on public.ff_containers for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.container.use','bookings.new.use'], public.auth_role() = any (array['admin','ops','sales','documentation']))))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.container.use','bookings.new.use'], public.auth_role() = any (array['admin','ops','sales','documentation']))));
drop trigger if exists a0_guard_tab_edit on public.ff_containers;
create trigger a0_guard_tab_edit before insert or update or delete on public.ff_containers for each row execute function public.guard_key_edit('rb.container.use', 'bookings.new.use');

drop policy if exists "rks tab container marks" on public.ff_container_activity_marks;
drop policy if exists "read ff container activity marks" on public.ff_container_activity_marks;
create policy "read ff container activity marks" on public.ff_container_activity_marks for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.container.view','tracker.page.view'], public.can_read_ff())));
drop policy if exists "write ff container activity marks" on public.ff_container_activity_marks;
create policy "write ff container activity marks" on public.ff_container_activity_marks for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.container.use', public.auth_role() = any (array['admin','ops','sales','documentation']))))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.container.use', public.auth_role() = any (array['admin','ops','sales','documentation']))));
drop trigger if exists a0_guard_tab_edit on public.ff_container_activity_marks;
create trigger a0_guard_tab_edit before insert or update or delete on public.ff_container_activity_marks for each row execute function public.guard_key_edit('rb.container.use');

-- ff_legs
drop policy if exists "rks_tab_select" on public.ff_legs;
drop policy if exists "read ff_legs" on public.ff_legs;
create policy "read ff_legs" on public.ff_legs for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.overview.view','rb.shipment.view','tracker.page.view','acc.invoices.view','bookings.list.view'], public.can_read_ff())));
drop policy if exists "write ff_legs" on public.ff_legs;
create policy "write ff_legs" on public.ff_legs for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.shipment.use','bookings.new.use'], public.can_write_ff())))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.shipment.use','bookings.new.use'], public.can_write_ff())));

-- Lifecycle: ticks and step dates. Invoice steps need their own key.
drop policy if exists "rks tab lifecycle" on public.ff_lifecycle_ticks;
drop policy if exists "read lifecycle ticks" on public.ff_lifecycle_ticks;
create policy "read lifecycle ticks" on public.ff_lifecycle_ticks for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.lifecycle.view', public.can_read_ff() and public.has_tab('lifecycle')))
         and ((select public.acc_gate('rb.lifecycle.invoice_steps.view', public.has_sensitive('lifecycle_invoice_steps')))
              or not exists (select 1 from public.lifecycle_steps st where st.id = ff_lifecycle_ticks.step_id and st.invoicing)));
drop trigger if exists a0_guard_tab_edit on public.ff_lifecycle_ticks;
create trigger a0_guard_tab_edit before insert or update or delete on public.ff_lifecycle_ticks for each row execute function public.guard_key_edit('rb.lifecycle.use');

drop policy if exists "read step dates" on public.ff_step_dates;
create policy "read step dates" on public.ff_step_dates for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.lifecycle.view','tracker.page.view','detention.page.view','rb.overview.view'], public.can_read_ff()))
         and ((not public.is_invoice_step_code(step_code)) or (select public.acc_gate('rb.lifecycle.invoice_steps.view', public.has_sensitive('lifecycle_invoice_steps')))));

-- Rates: customer lines (rb.rates), agent / buy side (rb.rates.agent)
drop policy if exists "rks tab rates" on public.ff_rate_lines;
drop policy if exists "rks_tab_select" on public.ff_rate_lines;
drop policy if exists "read ff rate lines" on public.ff_rate_lines;
create policy "read ff rate lines" on public.ff_rate_lines for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.rates.view', public.can_read_ff())));
drop policy if exists "write ff rate lines" on public.ff_rate_lines;
create policy "write ff rate lines" on public.ff_rate_lines for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.rates.use','bookings.new.use'], public.auth_role() = any (array['admin','ops','sales','documentation']))))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.rates.use','bookings.new.use'], public.auth_role() = any (array['admin','ops','sales','documentation']))));
drop trigger if exists a0_guard_tab_edit on public.ff_rate_lines;
create trigger a0_guard_tab_edit before insert or update or delete on public.ff_rate_lines for each row execute function public.guard_key_edit('rb.rates.use', 'bookings.new.use');

drop policy if exists "rate costs read" on public.ff_rate_costs;
create policy "rate costs read" on public.ff_rate_costs for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.rates.agent.view', public.has_sensitive('rates_agent'))));
drop policy if exists "rate costs write" on public.ff_rate_costs;
create policy "rate costs write" on public.ff_rate_costs for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.rates.agent.use', public.has_sensitive('rates_agent', true))))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.rates.agent.use', public.has_sensitive('rates_agent', true))));
drop trigger if exists a0_guard_tab_edit on public.ff_rate_costs;
create trigger a0_guard_tab_edit before insert or update or delete on public.ff_rate_costs for each row execute function public.guard_key_edit('rb.rates.agent.use');

drop policy if exists "agent rates read" on public.ff_agent_rates;
create policy "agent rates read" on public.ff_agent_rates for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.rates.agent.view', public.has_sensitive('rates_agent'))));
drop policy if exists "agent rates audit read" on public.ff_agent_rates_audit;
create policy "agent rates audit read" on public.ff_agent_rates_audit for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.rates.agent.view', public.has_sensitive('rates_agent'))));
drop policy if exists "rate audit read" on public.ff_rate_audit;
create policy "rate audit read" on public.ff_rate_audit for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.rates.agent.view', public.has_sensitive('rates_agent'))));

-- Documents
drop policy if exists "rks_tab_select" on public.ff_documents;
drop policy if exists "read ff_documents" on public.ff_documents;
create policy "read ff_documents" on public.ff_documents for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.documents.view','rb.overview.view'], public.can_read_ff())));
drop policy if exists "write ff_documents" on public.ff_documents;
create policy "write ff_documents" on public.ff_documents for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.documents.use', public.can_write_ff() or public.can_write_documents())))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.documents.use', public.can_write_ff() or public.can_write_documents())));
drop trigger if exists a0_guard_tab_edit on public.ff_documents;
create trigger a0_guard_tab_edit before insert or update or delete on public.ff_documents for each row execute function public.guard_key_edit('rb.documents.use');

drop policy if exists "rks tab documents" on public.ff_doc_files;
drop policy if exists "read ff doc files" on public.ff_doc_files;
create policy "read ff doc files" on public.ff_doc_files for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and deleted_at is null and (select public.acc_gate('rb.documents.view', public.can_read_ff())));
drop trigger if exists a0_guard_tab_edit on public.ff_doc_files;
create trigger a0_guard_tab_edit before insert or update or delete on public.ff_doc_files for each row execute function public.guard_key_edit('rb.documents.use');

drop policy if exists "rks tab documents drafts" on public.ff_doc_drafts;
drop policy if exists "read ff doc drafts" on public.ff_doc_drafts;
create policy "read ff doc drafts" on public.ff_doc_drafts for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.documents.generate.use', public.auth_role() = any (array['admin','documentation','ops']))));
drop trigger if exists a0_guard_tab_edit on public.ff_doc_drafts;
create trigger a0_guard_tab_edit before insert or update or delete on public.ff_doc_drafts for each row execute function public.guard_key_edit('rb.documents.generate.use');

-- Job order mails, reuse history
drop policy if exists "read booking mails" on public.ff_mails;
create policy "read booking mails" on public.ff_mails for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.job_order.mails.view', public.auth_role() = any (array['admin','ops','documentation']))));
drop policy if exists "read reuse history" on public.ff_reuse_history;
create policy "read reuse history" on public.ff_reuse_history for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('rb.overview.view', public.can_read_ff())));

-- ───────── 3. small helper functions ─────────
create or replace function public.can_tick_lifecycle() returns boolean
language sql stable security definer set search_path = public as $$ select public.acc_gate('rb.lifecycle.use', public.has_tab('lifecycle')) $$;

-- ───────── 4. booking functions: the old role test becomes the key ─────────
select public._a3_patch('public.add_ff_doc_file(uuid,text,text,text,bigint,text)'::regprocedure,
  $p$if public.auth_role() not in ('admin','ops','documentation') then raise exception 'Only Operations, Documentation and Admin can upload documents.'$p$,
  $p$if not public.acc_gate('rb.documents.upload.use', public.auth_role() in ('admin','ops','documentation')) then raise exception 'You do not have access to upload documents. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.approve_ff_doc_file(uuid,boolean)'::regprocedure,
  $p$if public.auth_role() not in ('admin','documentation') then raise exception 'Only Documentation and Admin can approve a document.'$p$,
  $p$if not public.acc_gate('rb.documents.approve_file.use', public.auth_role() in ('admin','documentation')) then raise exception 'You do not have access to approve documents. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.delete_ff_doc_file(uuid,text)'::regprocedure,
  $p$if public.auth_role() <> 'admin' then raise exception 'Only an Admin can delete a document.'$p$,
  $p$if not public.acc_gate('rb.documents.remove.use', public.auth_role() = 'admin') then raise exception 'You do not have access to remove documents. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.discard_ff_doc_draft(uuid,text)'::regprocedure,
  $p$if public.auth_role() not in ('admin','documentation') then raise exception 'Only Documentation and Admin can discard a document draft.'$p$,
  $p$if not public.acc_gate('rb.documents.generate.use', public.auth_role() in ('admin','documentation')) then raise exception 'You do not have access to generate documents. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.save_ff_doc_draft(uuid,text,jsonb)'::regprocedure,
  $p$if public.auth_role() not in ('admin','documentation') then raise exception 'Only Documentation and Admin can save a document draft.'$p$,
  $p$if not public.acc_gate('rb.documents.generate.use', public.auth_role() in ('admin','documentation')) then raise exception 'You do not have access to generate documents. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.issue_ff_document(uuid,text,text,integer,jsonb,text,text,bigint)'::regprocedure,
  $p$if public.auth_role() not in ('admin','documentation') then raise exception 'Only Documentation and Admin can issue a document.'$p$,
  $p$if not public.acc_gate('rb.documents.issue.use', public.auth_role() in ('admin','documentation')) then raise exception 'You do not have access to issue documents. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.set_ff_doc_portal(uuid,boolean)'::regprocedure,
  $p$if public.auth_role() not in ('admin','documentation') then raise exception 'Only Documentation and Admin can change what the portal shows.'$p$,
  $p$if not public.acc_gate('rb.documents.share_portal.use', public.auth_role() in ('admin','documentation')) then raise exception 'You do not have access to share documents with the portal. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.confirm_bl_check(uuid,text)'::regprocedure,
  $p$if not public.has_tab_edit('documents') then raise exception 'You can see Documents but not change them.'$p$,
  $p$if not public.acc_gate('rb.documents.check_bl.use', public.has_tab_edit('documents')) then raise exception 'You do not have access to check BL files. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.save_bl_check(uuid,jsonb,text)'::regprocedure,
  $p$if not public.ff_rules_tenant(f.tenant_id) or not public.has_tab('documents') then$p$,
  $p$if not public.ff_rules_tenant(f.tenant_id) or not public.can('rb.documents.check_bl.use') then$p$);
select public._a3_patch('public.record_bl_label(text,text,text)'::regprocedure,
  $p$if v_ten is null or not public.has_tab('documents') then$p$,
  $p$if v_ten is null or not public.acc_gate('rb.documents.check_bl.use', public.has_tab('documents')) then$p$);

select public._a3_patch('public.save_ff_step(uuid,text,date,text,integer,jsonb)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can change a lifecycle step.'$p$,
  $p$if not public.acc_gate('rb.lifecycle.use', public.auth_role() in ('admin', 'ops', 'documentation')) then raise exception 'You do not have access to change a lifecycle step. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.tick_ff_step(uuid,uuid,date,text)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can tick a lifecycle step.'$p$,
  $p$if not public.acc_gate('rb.lifecycle.use', public.auth_role() in ('admin', 'ops', 'documentation')) then raise exception 'You do not have access to tick a lifecycle step. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.untick_ff_step(uuid,text)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'documentation') then raise exception 'Only Documentation and Admin can untick a lifecycle step.'$p$,
  $p$if not public.acc_gate('rb.lifecycle.untick.use', public.auth_role() in ('admin', 'documentation')) then raise exception 'You do not have access to untick a lifecycle step. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.undo_ff_tick(uuid,uuid)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can undo a tick.'$p$,
  $p$if not public.acc_gate_any(array['rb.lifecycle.untick.use','rb.lifecycle.use'], public.auth_role() in ('admin', 'ops', 'documentation')) then raise exception 'You do not have access to undo a tick. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.skip_ff_step(uuid,uuid,text)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can skip a lifecycle step.'$p$,
  $p$if not public.acc_gate('rb.lifecycle.skip.use', public.auth_role() in ('admin', 'ops', 'documentation')) then raise exception 'You do not have access to skip a lifecycle step. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.set_ff_container_dates(uuid,text,jsonb)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can change container dates.'$p$,
  $p$if not public.acc_gate('rb.lifecycle.container_dates.use', public.auth_role() in ('admin', 'ops', 'documentation')) then raise exception 'You do not have access to change container dates. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.raise_ff_exception(uuid,text,text,date,date)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can raise an exception.'$p$,
  $p$if not public.acc_gate('rb.exceptions.use', public.auth_role() in ('admin', 'ops', 'documentation')) then raise exception 'You do not have access to raise an exception. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.close_ff_exception(uuid,text)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can close an exception.'$p$,
  $p$if not public.acc_gate('rb.exceptions.use', public.auth_role() in ('admin', 'ops', 'documentation')) then raise exception 'You do not have access to close an exception. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.set_ff_flag(uuid,text,text)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then raise exception 'Your role cannot change a booking flag.'$p$,
  $p$if not public.acc_gate_any(array['rb.hold.use','rb.cancel.use'], public.auth_role() in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management')) or (p_flag = 'hold' and not public.acc_gate('rb.hold.use', true)) then raise exception 'You do not have access to change a booking flag. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.set_ff_flag(uuid,text,text)'::regprocedure,
  $p$and public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can cancel a booking.'$p$,
  $p$and not public.acc_gate('rb.cancel.use', public.auth_role() in ('admin', 'ops', 'documentation')) then raise exception 'You do not have access to cancel a booking. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.request_booking_close(uuid,text)'::regprocedure,
  $p$if not public.has_tab_edit('freight') then raise exception 'You can see Bookings but not change them.'$p$,
  $p$if not public.acc_gate('rb.close.use', public.has_tab_edit('freight')) then raise exception 'You do not have access to close a booking. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.reclose_booking(uuid)'::regprocedure,
  $p$if not public.has_tab('freight') then raise exception 'Not allowed.'$p$,
  $p$if not public.acc_gate('rb.close.use', public.has_tab('freight')) then raise exception 'Not allowed.'$p$);
select public._a3_patch('public.request_discount(uuid,numeric,text)'::regprocedure,
  $p$if not public.can_write_ff() then raise exception 'You cannot change a shipment price.'$p$,
  $p$if not public.acc_gate('rb.discount_request.use', public.can_write_ff()) then raise exception 'You do not have access to ask for a discount. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.unlock_booking(uuid,text)'::regprocedure,
  $p$if public.auth_role() <> 'admin' then raise exception 'Only an Admin can unlock a locked booking.'$p$,
  $p$if not public.acc_gate('rb.unlock.use', public.auth_role() = 'admin') then raise exception 'You do not have access to unlock a booking. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.relock_booking(uuid)'::regprocedure,
  $p$if public.auth_role() <> 'admin' then raise exception 'Only an Admin can lock a booking again.'$p$,
  $p$if not public.acc_gate('rb.unlock.use', public.auth_role() = 'admin') then raise exception 'You do not have access to lock a booking. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.review_costing(uuid,text)'::regprocedure,
  $p$if not public.has_tab('reports') then raise exception 'The costing sheet is for people with the Reports tab.'$p$,
  $p$if not public.acc_gate('rb.costing.use', public.has_tab('reports')) then raise exception 'You do not have access to the costing sheet. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.save_agent_rates(uuid,jsonb,text)'::regprocedure,
  $p$if not public.has_sensitive('rates_agent', true) then raise exception 'You cannot change the agent rates.'$p$,
  $p$if not public.acc_gate('rb.rates.agent.use', public.has_sensitive('rates_agent', true)) then raise exception 'You cannot change the agent rates.'$p$);
select public._a3_patch('public.agent_rates_context(uuid)'::regprocedure,
  $p$if public.has_sensitive('rates_agent') then select max(r.updated_at)$p$,
  $p$if public.acc_gate('rb.rates.agent.view', public.has_sensitive('rates_agent')) then select max(r.updated_at)$p$);
select public._a3_patch('public.ff_payment_summary(uuid)'::regprocedure,
  $p$if not public.has_sensitive('lifecycle_invoice_steps') then return null; end if;$p$,
  $p$if not public.acc_gate('rb.lifecycle.invoice_steps.view', public.has_sensitive('lifecycle_invoice_steps')) then return null; end if;$p$);
select public._a3_patch('public.print_identity()'::regprocedure,
  $p$if not public.has_sensitive('print_identity') then$p$,
  $p$if not public.acc_gate('rb.documents.print_identity.use', public.has_sensitive('print_identity')) then$p$);
select public._a3_patch('public.record_job_order_mail(uuid,uuid,text,text,text,text,jsonb,text,boolean)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can send a job order.'$p$,
  $p$if not public.acc_gate('rb.job_order.send.use', public.auth_role() in ('admin', 'ops', 'documentation')) then raise exception 'You do not have access to send a job order. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.job_order_status(uuid)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'ops', 'documentation') then return null; end if;$p$,
  $p$if not public.acc_gate('rb.job_order.mails.view', public.auth_role() in ('admin', 'ops', 'documentation')) then return null; end if;$p$);
select public._a3_patch('public.record_history(text,uuid)'::regprocedure,
  $p$where public.auth_role() = 'admin' and a.tenant_id$p$,
  $p$where (case when p_table = 'ff_shipments' then public.acc_gate('rb.history.view', public.auth_role() = 'admin') else public.auth_role() = 'admin' end) and a.tenant_id$p$);

-- ff_steps_for / ff_step_eff: invoice steps follow their own key
select public._a3_patch('public.ff_steps_for(uuid)'::regprocedure,
  $p$(not st.invoicing or public.has_sensitive('lifecycle_invoice_steps'))$p$,
  $p$(not st.invoicing or public.acc_gate('rb.lifecycle.invoice_steps.view', public.has_sensitive('lifecycle_invoice_steps')))$p$);
select public._a3_patch('public.ff_step_eff(uuid)'::regprocedure,
  $p$or public.has_sensitive('lifecycle_invoice_steps'))$p$,
  $p$or public.acc_gate('rb.lifecycle.invoice_steps.view', public.has_sensitive('lifecycle_invoice_steps')))$p$);

-- The booking guards that look at the role: Shipment details / new booking keys
select public._a3_patch('public.guard_ff_booking_edit()'::regprocedure,
  $p$if public.auth_role() in ('ops', 'documentation') then$p$,
  $p$if public.acc_gate('rb.shipment.use', public.auth_role() in ('ops', 'documentation')) and public.auth_role() is distinct from 'admin' then$p$);
select public._a3_patch('public.guard_ff_booking_edit2()'::regprocedure,
  $p$if auth.uid() is null or public.auth_role() in ('admin', 'documentation', 'ops') then return new; end if;$p$,
  $p$if auth.uid() is null or public.auth_role() = 'admin' or public.acc_gate('rb.shipment.use', public.auth_role() in ('documentation', 'ops')) then return new; end if;$p$);
select public._a3_patch('public.guard_ff_new_booking()'::regprocedure,
  $p$if not (public.can_write_ff() or public.auth_role() = 'documentation') then return new; end if;$p$,
  $p$if not public.acc_gate('bookings.new.use', public.can_write_ff() or public.auth_role() = 'documentation') then return new; end if;$p$);

-- DSR (RKS): the three DSR keys
select public._a3_patch('public.dsr_import_rows()'::regprocedure,
  $p$if v_role is null or v_role not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then raise exception 'Your role cannot open the DSR.'$p$,
  $p$if v_role is null or not public.acc_gate('dsr.import.view', v_role in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management')) then raise exception 'You do not have access to the DSR. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.dsr_export_rows()'::regprocedure,
  $p$if v_role is null or v_role not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then raise exception 'Your role cannot open the DSR.'$p$,
  $p$if v_role is null or not public.acc_gate('dsr.export.view', v_role in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management')) then raise exception 'You do not have access to the DSR. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.dsr_customer_sheet(text)'::regprocedure,
  $p$if v_role is null or v_role not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then raise exception 'Your role cannot open the DSR.'$p$,
  $p$if v_role is null or not public.acc_gate('dsr.sheets.view', v_role in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management')) then raise exception 'You do not have access to the arrival sheets. Ask an Admin to tick it.'$p$);
select public._a3_patch('public.dsr_sheet_customers()'::regprocedure,
  $p$if v_role is null or v_role not in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management') then raise exception 'Your role cannot open the DSR.'$p$,
  $p$if v_role is null or not public.acc_gate('dsr.sheets.view', v_role in ('admin', 'ops', 'documentation', 'sales', 'finance', 'management')) then raise exception 'You do not have access to the arrival sheets. Ask an Admin to tick it.'$p$);

drop function public._a3_patch(regprocedure, text, text);

-- ───────── 7. keep what each person can really do today ─────────
-- A1 filled the ticks from the written rules; the proof of this step ran the REAL old checks under each person's login and found 16 keys where the two differ.
-- Each is set to what the old code really allows, so nobody gains or loses anything by this switch. (Before this step, 8 Dec, live: Dhananjay is still "Pending KYC" and
-- Sudarshan has not accepted the data-use terms, so neither can do anything today; their ticks below are what they will be able to do once active.)
delete from public.access_grants g using public.memberships m, public.tenants t
 where m.user_id = g.user_id and m.tenant_id = g.tenant_id and t.id = m.tenant_id and t.name ilike 'rks%'
   and ((g.user_id = '0137b53c-1264-43df-82ca-938a564fc977' and g.key in ('rb.documents.remove.use', 'rb.discount_request.use'))                       -- Chitra: only Admin removes documents; discount asks are for ops/sales/admin
     or (g.user_id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd' and g.key in ('rb.documents.approve_file.use', 'rb.documents.remove.use', 'rb.documents.generate.use', 'rb.documents.issue.use', 'rb.documents.share_portal.use', 'rb.lifecycle.untick.use'))  -- Dhananjay (ops): Documentation and Admin only
     or (g.user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8' and g.key in ('rb.lifecycle.use', 'rb.lifecycle.untick.use', 'rb.lifecycle.skip.use', 'rb.lifecycle.container_dates.use', 'rb.lifecycle.step_files.use', 'rb.flags.use')));  -- Sudarshan (finance): cannot change lifecycle steps
-- Chitra and Dhananjay still undo a tick through rb.lifecycle.use (undo_ff_tick accepts either key). Sudarshan can check BL files, hold and close today:
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select m.tenant_id, m.user_id, k.key, 'A3: matched to what the old code allowed'
  from public.memberships m join public.tenants t on t.id = m.tenant_id and t.name ilike 'rks%'
  cross join (values ('rb.documents.check_bl.use'), ('rb.close.use'), ('rb.hold.use')) k(key)
 where m.user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8'
on conflict (tenant_id, user_id, key) do nothing;


select set_config('a3.after', '1', true);
do $$
declare b jsonb := current_setting('a3.before')::jsonb; a jsonb := pg_temp.a3_snap(); k text; out text := ''; nd int := 0; nk int := 0;
begin
  for k in select jsonb_object_keys(b) order by 1 loop
    nk := nk + 1;
    if (b -> k) is distinct from (a -> k) then nd := nd + 1; out := out || E'
' || format('%s: old %s / can %s', k, b ->> k, a ->> k); end if;
  end loop;
  raise exception 'ROLLBACK_RESULT: compared=% differences=% %', nk, nd, out;
end $$;
