-- 4078 (kr/150, siddharth, 31 Dec 2026). Kinetic NVOCC only.
-- The person who made a draft invoice may delete it with a reason, as long as it was never sent for approval and no money is on it (A20). An Admin can bring it back for 30 days.
-- An Admin can take an agent SOA back to draft with a reason, as long as the agent has answered no line and nothing was built on it (A21).
-- After 4076. Undo: 4078_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4078) then raise exception '4078 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4076) then raise exception 'Run 4076 first. Nothing was changed.'; end if;
end $g$;
create function pg_temp.swap(s text, a text, b text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '4078: % has changed near: %. Nothing was changed.', s, left(a, 70); end if;
  insert into public._functions_before (migration, signature, body) values (4078, s, d) on conflict do nothing;
  execute replace(d, a, b);
end $f$;

-- 1. one's own draft that was never sent. Null = may be deleted, otherwise why not. Who made it is read from the audit log: created_by is only a name
create function public._own_draft_no(p_id uuid) returns text language sql stable security definer set search_path = '' as $f$
  select case
    when i.id is null or not public.kl_tenant(i.tenant_id) or i.booking_id is null or i.ff_shipment_id is not null or auth.uid() is null
      or auth.uid() is distinct from (select u.actor_id from public.audit_log u where u.record_id = i.id and u.table_name = 'invoices' and u.action = 'INSERT' order by u.changed_at limit 1)
      or public._portal_fenced() or not (public.acc_gate('acc.invoice.create.use', false) or public.acc_gate('kb.invoicing.use', false)) then 'Only an Admin can delete an invoice.'
    when i.locked_at is not null or i.doc_kind <> 'Proforma' then 'Only a draft can be deleted.'
    when exists (select 1 from public.rks_invoice_approvals a where a.invoice_id = i.id) then 'This draft was sent for approval before, so only an Admin can delete it.'
    when coalesce(i.published_to_portal, false) or exists (select 1 from public.send_log g where g.table_name = 'invoices' and g.record_id = i.id) then 'This draft was sent to the customer, so only an Admin can delete it.'
    when exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id) or coalesce(i.status, '') = 'Paid' then 'A payment is recorded on this draft, so only an Admin can delete it.' end
  from (select 1) x left join public.invoices i on i.id = p_id and i.tenant_id = public.auth_tenant_id() and i.made_in_erp and i.deleted_at is null $f$;
create function public.my_draft_deletable(p_id uuid) returns boolean language sql stable security definer set search_path = '' as $f$ select public._own_draft_no(p_id) is null $f$;
select pg_temp.swap('public.delete_invoice(uuid,text)', '  if not public.acc_gate(''acc.invoice.delete.use'', public.auth_role() = ''admin'') then
    raise exception ''Only an Admin can delete an invoice.'' using errcode = ''insufficient_privilege'';
  end if;', '  -- 4078: on a Kinetic NVOCC draft an Admin, or the person who made it if it was never sent. The "delete an invoice" tick alone is not enough there
  if not public.is_admin() and exists (select 1 from public.invoices i where i.id = p_id and i.tenant_id = public.auth_tenant_id() and public.kl_tenant(i.tenant_id) and i.booking_id is not null and i.ff_shipment_id is null) then
    if public._own_draft_no(p_id) is not null then raise exception ''%'', public._own_draft_no(p_id) using errcode = ''insufficient_privilege''; end if;
  elsif not public.acc_gate(''acc.invoice.delete.use'', public.auth_role() = ''admin'') then
    raise exception ''Only an Admin can delete an invoice.'' using errcode = ''insufficient_privilege'';
  end if;');

-- 2. an agent SOA taken back
alter table public.kl_settlements add column taken_back_at timestamptz, add column taken_back_by uuid, add column taken_back_reason text;
create function public.kl_settlement_take_back(p_settlement uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $f$
declare v_ten uuid := public.kl_agency_admin(); s record; v text;
begin
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Say why the SOA is taken back.' using errcode = 'restrict_violation'; end if;
  select id, ref, status, agent_id, month into s from public.kl_settlements where id = p_settlement and tenant_id = v_ten for update;
  if not found then raise exception 'Statement not found.'; end if;
  if s.status = 'draft' then raise exception 'This SOA is a draft already.' using errcode = 'restrict_violation'; end if;
  if s.status <> 'sent' then raise exception 'This SOA is finalised, so it cannot be taken back.' using errcode = 'restrict_violation'; end if;
  perform 1 from public.kl_settlement_lines l where l.settlement_id = s.id for update;
  if exists (select 1 from public.kl_settlement_lines l where l.settlement_id = s.id and not l.removed and (l.agent_says <> 'pending' or l.dispute_at is not null))
     or exists (select 1 from public.approvals a where a.tenant_id = v_ten and a.status = 'Pending' and ((a.entity_type = 'portal_soa_confirm' and a.entity_id = s.id::text)
        or (a.entity_type = 'portal_soa_dispute' and a.entity_id in (select l.id::text from public.kl_settlement_lines l where l.settlement_id = s.id)))) then
    raise exception 'The agent has answered a line already, so the SOA cannot be taken back. Settle the lines instead.' using errcode = 'restrict_violation'; end if;
  select n.invoice_no into v from public.kl_agent_notes n where n.settlement_id = s.id and n.status = 'Raised' limit 1;
  if v is not null then raise exception 'The note % was raised on this SOA. Cancel it first.', v using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.kl_settlement_payments p where p.settlement_id = s.id and p.removed_at is null) then raise exception 'A payment is recorded on this SOA. Take it off first.' using errcode = 'restrict_violation'; end if;
  select o.ref into v from public.kl_settlements o where o.tenant_id = v_ten and o.agent_id = s.agent_id and o.month > s.month and o.status <> 'draft' order by o.month limit 1;
  if v is not null then raise exception '% was sent after this one and carries its balance. Take that one back first.', v using errcode = 'restrict_violation'; end if;
  update public.kl_settlements set status = 'draft', sent_at = null, sent_by = null, taken_back_at = now(), taken_back_by = auth.uid(), taken_back_reason = btrim(p_reason) where id = s.id;
end $f$;
select pg_temp.swap('public.kl_settlement_sheet(uuid)', '''settled_at'', s.settled_at,', '''settled_at'', s.settled_at, ''taken_back'', case when s.taken_back_at is not null then jsonb_build_object(''at'', s.taken_back_at, ''by'', (select p.name from public.profiles p where p.id = s.taken_back_by), ''reason'', s.taken_back_reason) end,');

revoke all on function public._own_draft_no(uuid), public.my_draft_deletable(uuid), public.kl_settlement_take_back(uuid, text) from public, anon, authenticated;
grant execute on function public.my_draft_deletable(uuid), public.kl_settlement_take_back(uuid, text) to authenticated;
insert into public._functions_before (migration, signature, body) values (4078, '(done)', 'select 1');
notify pgrst, 'reload schema';
