-- 0282 Access A5: Agents and SOA run on can(key) (RKS). Kinetic keeps its old checks until its own switch.
-- Covers: agents list/profile/contacts/notes/documents, agreement & charges & detention slabs, agent Reports/money totals/invoices, delete agent;
-- SOA page, agent statements (new, payments, finalise), monthly SOA (import, lines, giveback, purchase bills), year-end statement, settle, no-carry.
-- Deliberately still Admin-only (kept as written, not tickable): reopening a finalised SOA / statement, deciding charge changes, deleting an agent document.
-- Apply as ONE transaction through execute_sql. Needs 0280 (acc_gate helpers, guard_key_edit).
begin;

create or replace function public._a5_patch(p_fn regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text; v_n int;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
  if v_n <> 1 then raise exception 'A5 patch: % matches in % for [%]', v_n, p_fn, left(p_old, 80); end if;
  execute regexp_replace(v_def, v_pat, replace(p_new, '\', '\\'));
end $$;

-- ───────── 1. key-aware versions of the two Admin checks (the old no-argument ones stay: Admin only) ─────────
create or replace function public.soa_admin(p_key text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if public.ff_rules_tenant(public.auth_tenant_id()) then
    if not public.can(p_key) then raise exception 'You do not have access to the Statement of Account. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  elsif public.auth_role() <> 'admin' then
    raise exception 'The Statement of Account is for Admins only.' using errcode = 'insufficient_privilege';
  end if;
end $$;
create or replace function public.stmt_admin(p_key text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_rks_tenant(public.auth_tenant_id()) then raise exception 'Agent statements are for RKS only.' using errcode = 'insufficient_privilege'; end if;
  if not public.can(p_key) then raise exception 'You do not have access to agent statements. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
end $$;
revoke all on function public.soa_admin(text), public.stmt_admin(text) from public, anon;
grant execute on function public.soa_admin(text), public.stmt_admin(text) to authenticated;

-- ───────── 2. SOA / statement functions: each one names its key ─────────
do $do$
declare r record;
begin
  for r in select * from (values
    ('public.soa_exists(uuid,date)', 'soa_admin', 'soa.page.view'), ('public.soa_open(uuid,date)', 'soa_admin', 'soa.page.view'), ('public.soa_carry_list(uuid)', 'soa_admin', 'soa.page.view'),
    ('public.soa_duplicates(uuid)', 'soa_admin', 'soa.page.view'), ('public.soa_later_final(uuid)', 'soa_admin', 'soa.page.view'), ('public.soa_refresh(uuid)', 'soa_admin', 'soa.page.view'),
    ('public.soa_recheck(uuid)', 'soa_admin', 'soa.page.view'), ('public.soa_complete(uuid)', 'soa_admin', 'soa.page.view'),
    ('public.soa_import(jsonb)', 'soa_admin', 'soa.month.import.use'), ('public.soa_save_mapping(uuid,jsonb)', 'soa_admin', 'soa.month.import.use'), ('public.soa_remove_upload(uuid)', 'soa_admin', 'soa.month.import.use'),
    ('public.soa_save_agreement(jsonb)', 'soa_admin', 'agents.agreement.use'), ('public.soa_set_dd_days(uuid,integer)', 'soa_admin', 'agents.agreement.use'), ('public.soa_set_dd_slabs(uuid,jsonb,numeric)', 'soa_admin', 'agents.agreement.use'),
    ('public.soa_add_line(jsonb)', 'soa_admin', 'soa.month.lines.use'), ('public.soa_accept_line(uuid,text,boolean)', 'soa_admin', 'soa.month.lines.use'), ('public.soa_delete_line(uuid)', 'soa_admin', 'soa.month.lines.use'),
    ('public.soa_link_line(uuid,uuid)', 'soa_admin', 'soa.month.lines.use'), ('public.soa_move_line(uuid,text,text)', 'soa_admin', 'soa.month.lines.use'), ('public.soa_set_overhead(uuid,text,boolean)', 'soa_admin', 'soa.month.lines.use'),
    ('public.soa_set_opening(uuid,numeric)', 'soa_admin', 'soa.month.lines.use'), ('public.soa_mark_prior(uuid,date)', 'soa_admin', 'soa.month.lines.use'), ('public.soa_attach_receipt(uuid,text,text)', 'soa_admin', 'soa.month.lines.use'),
    ('public.soa_gb_delete(uuid)', 'soa_admin', 'soa.month.giveback.use'), ('public.soa_gb_import(uuid,jsonb,text,text)', 'soa_admin', 'soa.month.giveback.use'), ('public.soa_gb_preview(uuid,jsonb)', 'soa_admin', 'soa.month.giveback.use'),
    ('public.soa_gb_save(jsonb)', 'soa_admin', 'soa.month.giveback.use'), ('public.soa_gb_set_dispute(uuid,text,text)', 'soa_admin', 'soa.month.giveback.use'),
    ('public.soa_finalise(uuid,boolean)', 'soa_admin', 'soa.statement.finalise.use'), ('public.soa_no_carry(uuid,text)', 'soa_admin', 'soa.no_carry.use'),
    ('public.soa_agents_to_settle()', 'soa_admin', 'soa.settle.use'), ('public.soa_mark_nothing(uuid,date,text)', 'soa_admin', 'soa.settle.use'),
    ('public.soa_year_statement_data(uuid,text)', 'soa_admin', 'soa.year.statement.use'), ('public.soa_year_stmt_record(uuid,text,text)', 'soa_admin', 'soa.year.statement.use'), ('public.soa_year_stmt_sign(uuid,text)', 'soa_admin', 'soa.year.statement.use'),
    ('public.statement_list(uuid)', 'stmt_admin', 'soa.page.view'), ('public.statement_get(uuid)', 'stmt_admin', 'soa.page.view'), ('public.statement_incomplete()', 'stmt_admin', 'soa.page.view'),
    ('public.statement_booking_view(uuid)', 'stmt_admin', 'soa.page.view'),
    ('public.statement_create(uuid,date,date)', 'stmt_admin', 'soa.statement.new.use'), ('public.statement_refresh(uuid)', 'stmt_admin', 'soa.statement.new.use'), ('public.statement_set_included(uuid,uuid,boolean,text)', 'stmt_admin', 'soa.statement.new.use'),
    ('public.statement_add_payment(uuid,date,numeric,text,text)', 'stmt_admin', 'soa.statement.payments.use'), ('public.statement_delete_payment(uuid)', 'stmt_admin', 'soa.statement.payments.use'),
    ('public.statement_add_adjustment(uuid,text,integer,numeric,text)', 'stmt_admin', 'soa.statement.payments.use'), ('public.statement_delete_adjustment(uuid)', 'stmt_admin', 'soa.statement.payments.use'),
    ('public.statement_finalise(uuid)', 'stmt_admin', 'soa.statement.finalise.use'),
    ('public.agent_report_money(uuid,date,date)', 'stmt_admin', 'agents.money_totals.view')
  ) v(fn, helper, key) loop
    perform public._a5_patch(r.fn::regprocedure, 'perform public.' || r.helper || '();', 'perform public.' || r.helper || '(''' || r.key || ''');');
  end loop;
end $do$;

select public._a5_patch('public.soa_purchase_bills(uuid,date)'::regprocedure,
  $p$where public.auth_role() = 'admin' and b.tenant_id = public.auth_tenant_id()$p$,
  $p$where public.acc_gate('soa.month.purchase_bills.use', public.auth_role() = 'admin') and b.tenant_id = public.auth_tenant_id()$p$);
select public._a5_patch('public.statement_booking_flags(uuid)'::regprocedure,
  $p$if public.auth_role() <> 'admin' or not public.has_sensitive('agents_soa') then return '[]'::jsonb; end if;$p$,
  $p$if not public.acc_gate('soa.page.view', public.auth_role() = 'admin' and public.has_sensitive('agents_soa')) then return '[]'::jsonb; end if;$p$);

-- ───────── 3. agent functions ─────────
select public._a5_patch('public.add_agent_doc_file(uuid,text,text,text,bigint,text)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'documentation') then$p$,
  $p$if not public.acc_gate('agents.documents.use', public.auth_role() in ('admin', 'documentation')) then$p$);
select public._a5_patch('public.agent_invoices(uuid)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'finance') then$p$,
  $p$if not public.acc_gate('agents.invoices.view', public.auth_role() in ('admin', 'finance')) then$p$);
select public._a5_patch('public.request_agent_charge_change(uuid,text,uuid,jsonb,text)'::regprocedure,
  $p$if not public.is_admin() then raise exception 'Only an Admin can ask to change agreed charges.'$p$,
  $p$if not public.acc_gate('agents.agreement.request_change.use', public.is_admin()) then raise exception 'Only an Admin can ask to change agreed charges.'$p$);
select public._a5_patch('public.set_agent_agreement_dates(uuid,date,date)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'documentation') then raise exception 'Only Documentation and Admin can set the agreement dates.'$p$,
  $p$if not public.acc_gate('agents.profile.use', public.auth_role() in ('admin', 'documentation')) then raise exception 'You do not have access to set the agreement dates. Ask an Admin to tick it.'$p$);

-- ───────── 4. tables ─────────
-- agents
drop policy if exists "rks agents readers" on public.agents;
create policy "rks agents readers" on public.agents as restrictive for select
  using ((not public.is_rks_tenant(tenant_id)) or (select public.acc_gate_any(array['agents.list.view','agents.profile.view','agents.reports.view','agents.agreement.view','agents.documents.view','soa.page.view','bookings.list.view','rb.overview.view','rb.shipment.view','rb.rates.agent.view','rb.rates.view','cust.shipments.view','acc.invoices.view','dsr.import.view','dsr.export.view','dsr.sheets.view'], true)));
drop policy if exists "rks agents update" on public.agents;
create policy "rks agents update" on public.agents as restrictive for update
  using ((not public.is_rks_tenant(tenant_id)) or (select public.can('agents.profile.use')))
  with check ((not public.is_rks_tenant(tenant_id)) or (select public.can('agents.profile.use')));
drop policy if exists "rks agents delete admin" on public.agents;
create policy "rks agents delete admin" on public.agents as restrictive for delete
  using ((not public.is_rks_tenant(tenant_id)) or (select public.can('agents.delete.use')));
drop trigger if exists a0_guard_tab_edit on public.agents;
create trigger a0_guard_tab_edit before insert or update or delete on public.agents for each row execute function public.guard_key_edit('agents.profile.use', 'bookings.new.use');

-- contacts
drop policy if exists "rks tab agents contacts" on public.agent_contacts;
drop policy if exists "rks agent contacts readers" on public.agent_contacts;
create policy "rks agent contacts readers" on public.agent_contacts as restrictive for select
  using (exists (select 1 from public.agents a where a.id = agent_contacts.agent_id and ((not public.is_rks_tenant(a.tenant_id)) or (select public.can('agents.profile.view')))));
drop policy if exists "rks agent contacts insert" on public.agent_contacts;
create policy "rks agent contacts insert" on public.agent_contacts as restrictive for insert
  with check (exists (select 1 from public.agents a where a.id = agent_contacts.agent_id and ((not public.is_rks_tenant(a.tenant_id)) or (select public.can('agents.contacts.use')))));
drop policy if exists "rks agent contacts update" on public.agent_contacts;
create policy "rks agent contacts update" on public.agent_contacts as restrictive for update
  using (exists (select 1 from public.agents a where a.id = agent_contacts.agent_id and ((not public.is_rks_tenant(a.tenant_id)) or (select public.can('agents.contacts.use')))))
  with check (exists (select 1 from public.agents a where a.id = agent_contacts.agent_id and ((not public.is_rks_tenant(a.tenant_id)) or (select public.can('agents.contacts.use')))));
drop policy if exists "rks agent contacts delete" on public.agent_contacts;
create policy "rks agent contacts delete" on public.agent_contacts as restrictive for delete
  using (exists (select 1 from public.agents a where a.id = agent_contacts.agent_id and ((not public.is_rks_tenant(a.tenant_id)) or (select public.can('agents.contacts.use')))));

-- notes
drop policy if exists "rks tab agent notes" on public.agent_notes;
drop policy if exists "read agent notes" on public.agent_notes;
create policy "read agent notes" on public.agent_notes for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('agents.profile.view', public.auth_role() = any (array['admin','ops','documentation']))));
drop policy if exists "add agent notes" on public.agent_notes;
create policy "add agent notes" on public.agent_notes for insert
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('agents.notes.use', public.auth_role() = any (array['admin','ops','documentation'])))
    and exists (select 1 from public.agents a where a.id = agent_notes.agent_id and a.tenant_id = (select public.auth_tenant_id())));

-- document files
drop policy if exists "rks tab agent docs" on public.agent_doc_files;
drop policy if exists "read agent doc files" on public.agent_doc_files;
create policy "read agent doc files" on public.agent_doc_files for select
  using (tenant_id = (select public.auth_tenant_id()) and deleted_at is null and (select public.acc_gate('agents.documents.view', public.auth_role() = any (array['admin','ops','documentation']))));

-- agreement, charges, slabs
drop policy if exists "rks tab agreed charges" on public.agent_agreed_charges;
drop policy if exists "rks sensitive agreement" on public.agent_agreed_charges;
drop policy if exists "read agreed charges" on public.agent_agreed_charges;
create policy "read agreed charges" on public.agent_agreed_charges for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('agents.agreement.view', public.auth_role() = any (array['admin','finance','documentation','management']))));
drop policy if exists "rks tab charge history" on public.agent_charge_history;
drop policy if exists "rks sensitive charge history" on public.agent_charge_history;
drop policy if exists "read charge history" on public.agent_charge_history;
create policy "read charge history" on public.agent_charge_history for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('agents.agreement.view', public.auth_role() = any (array['admin','finance','documentation','management']))));
drop policy if exists "rks sensitive detention slabs" on public.line_detention_slabs;
create policy "rks sensitive detention slabs" on public.line_detention_slabs as restrictive for select
  using ((not public.is_rks_tenant(tenant_id)) or (select public.can('agents.agreement.view')));

-- SOA tables and agent statements
do $do$
declare t text;
begin
  foreach t in array array['agent_statement_adjustments','agent_statement_bookings','agent_statement_log','agent_statement_payments','agent_statements'] loop
    execute format('drop policy if exists "admin reads statements" on public.%I', t);
    execute format($q$create policy "admin reads statements" on public.%I for select using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('soa.page.view', public.auth_role() = 'admin' and public.has_sensitive('agents_soa'))))$q$, t);
  end loop;
  foreach t in array array['agent_year_statement','soa_agreements','soa_column_maps','soa_dd','soa_giveback','soa_giveback_notes','soa_lines','soa_months','soa_nothing_to_settle','soa_reopens','soa_settle_email_queue','soa_uploads'] loop
    execute format('drop policy if exists "soa admin read" on public.%I', t);
    execute format($q$create policy "soa admin read" on public.%I for select using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('soa.page.view', public.auth_role() = 'admin')))$q$, t);
  end loop;
  foreach t in array array['soa_agreement_dd','soa_agreement_rates'] loop
    execute format('drop policy if exists "soa admin read" on public.%I', t);
    execute format($q$create policy "soa admin read" on public.%I for select using (exists (select 1 from public.soa_agreements a where a.id = %I.agreement_id and a.tenant_id = (select public.auth_tenant_id())) and (select public.acc_gate('soa.page.view', public.auth_role() = 'admin')))$q$, t, t);
  end loop;
end $do$;

drop function public._a5_patch(regprocedure, text, text);

commit;
