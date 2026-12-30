-- A second run stops here and changes nothing; 3916_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3916 and signature = '(done)') then raise exception '3916 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3916 (Siddharth, 29 Dec 2026: "add invoice approval system, same as rks in fedrex as well, itll go to capt. khurana and sandesh for approval, either one can approve"):
-- 1. cfs_approvers: who decides on a Fedrex proforma. One yes or no is enough, whoever gives it first. An Admin changes the people in Settings.
-- 2. cfs_invoice_approvals: every time a proforma is sent, by whom, what it said, who decided and with which comment. Only the functions below write to it.
-- 3. An approval belongs to exactly what was sent. A change after sending closes the request, and the proforma has to be sent again.
-- 4. The old way (anyone with the approvals tick) is closed. The tax invoice still needs an approved proforma, as before (3907), and no approval of its own.
-- Proformas approved before stay approved. RKS and Kinetic have their own tables and functions; nothing of theirs is touched.
insert into public._functions_before (migration, signature, body) select 3916, s, pg_get_functiondef(s::regprocedure) from unnest(array['public.cfs_decide_proforma(uuid,boolean,text)']) s;

create table public.cfs_approvers (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  sort smallint not null default 1,
  primary key (tenant_id, user_id));
create table public.cfs_invoice_approvals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  invoice_id uuid not null references public.cfs_invoices(id) on delete cascade,
  status text not null default 'Waiting' check (status in ('Waiting', 'Approved', 'Rejected', 'Changed', 'Withdrawn')),
  said jsonb not null,          -- what the proforma said when it was sent
  fingerprint text not null,    -- md5 of it
  sent_ref text, sent_by uuid, sent_by_name text, sent_note text, sent_at timestamptz not null default clock_timestamp(),
  decided_by uuid, decided_by_name text, comment text, closed_at timestamptz,
  check (status not in ('Approved', 'Rejected') or (decided_by is not null and closed_at is not null)));
create unique index cfs_invoice_approvals_one_waiting on public.cfs_invoice_approvals (invoice_id) where status = 'Waiting';
create index cfs_invoice_approvals_invoice on public.cfs_invoice_approvals (invoice_id, sent_at desc);
create index cfs_invoice_approvals_tenant on public.cfs_invoice_approvals (tenant_id, status, sent_at desc);
alter table public.cfs_approvers enable row level security;
alter table public.cfs_invoice_approvals enable row level security;
revoke all on public.cfs_approvers, public.cfs_invoice_approvals from public, anon, authenticated;

-- Capt. Khurana and Sandesh, both Admins of Fedrex
insert into public.cfs_approvers (tenant_id, user_id, sort)
select m.tenant_id, m.user_id, x.sort from (values ('2aee237f-6dc4-4a4a-8fc6-4d77839cd579'::uuid, 1), ('382a6c3e-8622-4176-918b-1bd65edb3c9b'::uuid, 2)) x(u, sort)
  join public.memberships m on m.user_id = x.u and m.role = 'admin' where public.is_fedrex_tenant(m.tenant_id);

-- the approvers who can decide today: still an active Admin of the company
create function public._cfs_approvers(p_tenant uuid) returns table (user_id uuid, name text, sort smallint) language sql stable security definer set search_path to 'public' as $f$
  select a.user_id, p.name, a.sort from public.cfs_approvers a join public.profiles p on p.id = a.user_id and p.status = 'Active'
   where a.tenant_id = p_tenant and exists (select 1 from public.memberships m where m.user_id = a.user_id and m.tenant_id = p_tenant and m.role = 'admin') order by a.sort, p.name $f$;

create function public._cfs_is_approver() returns boolean language sql stable security definer set search_path to 'public' as $f$
  select auth.uid() is not null and public.is_fedrex_tenant(public.auth_tenant_id()) and exists (select 1 from public._cfs_approvers(public.auth_tenant_id()) a where a.user_id = auth.uid()) $f$;

create function public._cfs_approvers_words(p_tenant uuid) returns text language sql stable security definer set search_path to 'public' as $f$
  select coalesce(string_agg(name, ' or ' order by sort, name), 'an approver (none is set in Settings)') from public._cfs_approvers(p_tenant) $f$;

create function public._cfs_approval_on(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select coalesce((select value from public.cfs_config where tenant_id = p_tenant and key = 'proforma_approval'), 'on') <> 'off' $f$;

-- everything the customer reads on the proforma; not what is paid on it
create function public._cfs_proforma_says(p_invoice uuid) returns jsonb language sql stable security definer set search_path to 'public' as $f$
  select jsonb_build_object('no', i.proforma_no, 'cfs', i.partner_code, 'jo', i.job_order_id, 'lot', i.lot_id, 'party', i.customer_name, 'gstin', i.customer_gstin, 'address', i.customer_address, 'pan', i.customer_pan, 'state', i.customer_state,
    'date', i.invoice_date, 'due', i.due_date, 'delivery', i.delivery_date, 'pos', i.place_of_supply, 'tax', i.gst_mode, 'rcm', i.rcm, 'pay', i.payment_mode, 'remarks', i.remarks, 'irn', i.irn, 'cha', i.cha_name, 'consignee', i.consignee_name,
    'bl', i.bl_no, 'igm', i.igm_no, 'igm_date', i.igm_date, 'item', i.item_no, 'boe', i.boe_no, 'boe_date', i.boe_date, 'vessel', i.vessel, 'line', i.line_name, 'goods', i.item_desc,
    'subtotal', i.subtotal, 'cgst', i.cgst, 'sgst', i.sgst, 'igst', i.igst, 'round_off', i.round_off, 'total', i.total,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('name', l.description, 'sac', l.sac, 'uom', l.uom, 'qty', l.qty, 'rate', l.rate, 'gst', l.gst_rate, 'amount', l.amount) order by l.sr, l.id) from public.cfs_invoice_lines l where l.invoice_id = i.id), '[]'::jsonb),
    'boxes', coalesce((select jsonb_agg(jsonb_build_object('no', c.container_no, 'size', c.size, 'cargo', c.cargo, 'scan', c.scan_type, 'examine', c.examine, 'weight', c.weight, 'in', c.gate_in, 'from', c.storage_from, 'to', c.storage_to, 'days', c.total_days, 'storage', c.storage_charges)
      order by c.sr, c.id) from public.cfs_invoice_containers c where c.invoice_id = i.id), '[]'::jsonb))
    from public.cfs_invoices i where i.id = p_invoice $f$;

create function public._cfs_proforma_event(p_invoice uuid, p_words text, p_reason text) returns void language sql security definer set search_path to 'public' as $f$
  insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, reason, by_name)
  select i.tenant_id, i.job_order_id, 'proforma', 'Proforma ' || coalesce(i.proforma_no, i.invoice_no) || ' ' || p_words, p_reason, (select name from public.profiles where id = auth.uid()) from public.cfs_invoices i where i.id = p_invoice and i.job_order_id is not null $f$;

-- Looked at when the save is complete (lines and boxes are written after the invoice itself): a change closes the request, a deleted draft leaves the list.
create function public.cfs_proforma_changed() returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare a public.cfs_invoice_approvals; i public.cfs_invoices;
begin
  select * into i from public.cfs_invoices where id = new.id;
  if not found or i.status <> 'draft' then return null; end if;
  select * into a from public.cfs_invoice_approvals where invoice_id = i.id order by sent_at desc limit 1 for update;
  if not found or a.status not in ('Waiting', 'Approved') then return null; end if;
  if i.deleted_at is not null then
    if a.status = 'Waiting' then update public.cfs_invoice_approvals set status = 'Withdrawn', closed_at = now() where id = a.id; end if;
  elsif (a.status = 'Approved' and i.approved_at is null) or a.fingerprint <> md5(public._cfs_proforma_says(i.id)::text) then
    update public.cfs_invoice_approvals set status = 'Changed', closed_at = case when a.status = 'Waiting' then now() else closed_at end where id = a.id;
    if i.approved_at is not null then
      perform set_config('cfs.inv_rpc', '1', true);
      update public.cfs_invoices set approved_at = null, approved_by_name = null where id = i.id;
      perform set_config('cfs.inv_rpc', '', true);
    end if;
  end if;
  return null;
end $f$;
create constraint trigger cfs_proforma_changed after update on public.cfs_invoices deferrable initially deferred for each row when (old.status = 'draft') execute function public.cfs_proforma_changed();

create function public.cfs_proforma_send(p_id uuid, p_note text default null) returns uuid language plpgsql security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); i public.cfs_invoices; v_says jsonb; v_note text := nullif(left(btrim(coalesce(p_note, '')), 1000), ''); v_id uuid;
begin
  if not coalesce(public.cfs_ok(t, 'cfs.invoices.use'), false) then raise exception 'Only someone who makes invoices can send one for approval.' using errcode = 'insufficient_privilege'; end if;
  select * into i from public.cfs_invoices where id = p_id and tenant_id = t and deleted_at is null for update;
  if not found or i.status <> 'draft' then raise exception 'Only a proforma is sent for approval.' using errcode = 'check_violation'; end if;
  if not public._cfs_approval_on(t) then raise exception 'Approval is switched off in Settings, so this proforma needs none.' using errcode = 'check_violation'; end if;
  if i.approved_at is not null then raise exception 'This proforma is approved already.' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.cfs_invoice_approvals where invoice_id = i.id and status = 'Waiting') then raise exception 'This proforma is waiting for approval already.' using errcode = 'check_violation'; end if;
  if not exists (select 1 from public._cfs_approvers(t)) then raise exception 'No approver is set. An Admin picks them in Settings.' using errcode = 'check_violation'; end if;
  if not i.total > 0 then raise exception 'The total of this proforma is zero.' using errcode = 'check_violation'; end if;
  v_says := public._cfs_proforma_says(i.id);
  insert into public.cfs_invoice_approvals (tenant_id, invoice_id, said, fingerprint, sent_ref, sent_by, sent_by_name, sent_note)
  values (t, i.id, v_says, md5(v_says::text), coalesce(i.proforma_no, i.invoice_no), auth.uid(), (select name from public.profiles where id = auth.uid()), v_note) returning id into v_id;
  if i.approve_note is not null then -- the "sent back" of the round before
    perform set_config('cfs.inv_rpc', '1', true);
    update public.cfs_invoices set approved_by_name = null, approve_note = null where id = i.id;
    perform set_config('cfs.inv_rpc', '', true);
  end if;
  perform public._cfs_proforma_event(i.id, 'sent for approval', v_note);
  return v_id;
end $f$;

create function public.cfs_proforma_decide(p_approval uuid, p_ok boolean, p_comment text, p_seen text) returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); a public.cfs_invoice_approvals; i public.cfs_invoices; v_c text := nullif(left(btrim(coalesce(p_comment, '')), 1000), ''); v_name text := (select name from public.profiles where id = auth.uid()); v_inv uuid;
begin
  if not coalesce(public._cfs_is_approver(), false) then raise exception 'Only % can approve or reject a proforma.', public._cfs_approvers_words(t) using errcode = 'insufficient_privilege'; end if;
  if p_ok is null then raise exception 'Approve it or reject it.' using errcode = 'check_violation'; end if;
  select invoice_id into v_inv from public.cfs_invoice_approvals where id = p_approval and tenant_id = t;
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  -- the invoice first, then the request: the same order a save takes them in, so the two never wait for each other
  select * into i from public.cfs_invoices where id = v_inv for update;
  select * into a from public.cfs_invoice_approvals where id = p_approval for update;
  if a.status <> 'Waiting' then
    return jsonb_build_object('result', 'closed', 'message', case a.status when 'Approved' then a.decided_by_name || ' has approved it already.' when 'Rejected' then a.decided_by_name || ' has rejected it already.'
      when 'Changed' then 'It was changed after it was sent, so it is no longer waiting.' else 'It was taken back, so it is no longer waiting.' end);
  end if;
  if i.status <> 'draft' or i.deleted_at is not null then raise exception 'This is not a proforma any more.' using errcode = 'check_violation'; end if;
  if p_seen is distinct from a.fingerprint or a.fingerprint <> md5(public._cfs_proforma_says(i.id)::text) then raise exception 'This proforma is not the one you opened. Open it again and look at it first.' using errcode = 'check_violation'; end if;
  update public.cfs_invoice_approvals set status = case when p_ok then 'Approved' else 'Rejected' end, decided_by = auth.uid(), decided_by_name = v_name, comment = v_c, closed_at = now() where id = a.id;
  perform set_config('cfs.inv_rpc', '1', true);
  update public.cfs_invoices set approved_at = case when p_ok then now() end, approved_by_name = v_name, approve_note = case when not p_ok then coalesce(v_c, 'No reason was given.') end where id = i.id;
  perform set_config('cfs.inv_rpc', '', true);
  perform public._cfs_proforma_event(i.id, case when p_ok then 'approved' else 'rejected' end, v_c);
  return jsonb_build_object('result', case when p_ok then 'approved' else 'rejected' end);
end $f$;

create function public.cfs_proforma_take_back(p_approval uuid) returns void language plpgsql security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); a public.cfs_invoice_approvals;
begin
  if not coalesce(public.cfs_ok(t, 'cfs.invoices.use'), false) then raise exception 'Only someone who makes invoices can take one back.' using errcode = 'insufficient_privilege'; end if;
  select * into a from public.cfs_invoice_approvals where id = p_approval and tenant_id = t for update;
  if not found or a.status <> 'Waiting' then raise exception 'This proforma is not waiting any more.' using errcode = 'check_violation'; end if;
  update public.cfs_invoice_approvals set status = 'Withdrawn', closed_at = now() where id = a.id;
  perform public._cfs_proforma_event(a.invoice_id, 'taken back from approval', null);
end $f$;

-- the approvals screen: all that wait, and the last word on each proforma of the past 120 days
create function public.cfs_proforma_approvals(p_invoice uuid default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); v_me boolean := coalesce(public._cfs_is_approver(), false); v_use boolean := coalesce(public.cfs_ok(t, 'cfs.invoices.use'), false);
begin
  if not v_me and not coalesce(public.cfs_ok(t, 'cfs.invoices.view'), false) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return (with r as (
      select a.*, row_number() over (partition by a.invoice_id order by a.sent_at desc) rn from public.cfs_invoice_approvals a where a.tenant_id = t and (p_invoice is null or a.invoice_id = p_invoice))
    select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'invoice_id', r.invoice_id, 'status', r.status, 'seen', r.fingerprint, 'ref', r.sent_ref, 'party', i.customer_name, 'booking', j.jo_no, 'cfs', i.partner_code, 'total', (r.said->>'total')::numeric,
        'sent_by', r.sent_by_name, 'sent_by_me', r.sent_by = auth.uid(), 'sent_note', r.sent_note, 'sent_at', r.sent_at, 'closed_at', r.closed_at, 'latest', true, 'for_me', r.status = 'Waiting' and v_me, 'may_take_back', r.status = 'Waiting' and v_use,
        'old_dates', coalesce(i.needs_refresh, false), 'issued', i.status <> 'draft',
        'before', (select jsonb_build_object('said', b.said, 'at', b.sent_at) from public.cfs_invoice_approvals b where b.invoice_id = r.invoice_id and b.sent_at < r.sent_at order by b.sent_at desc limit 1), 'said', r.said,
        'people', (select coalesce(jsonb_agg(jsonb_build_object('step', p.n, 'name', p.name, 'decision', p.decision, 'comment', p.comment, 'at', p.at) order by p.n), '[]'::jsonb) from (
           select row_number() over (order by z.sort, z.name) n, z.* from (
             select x.sort, x.name, case when x.user_id = r.decided_by and r.status in ('Approved', 'Rejected', 'Changed') then (case when r.status = 'Rejected' then 'Rejected' else 'Approved' end) end decision,
                    case when x.user_id = r.decided_by then r.comment end comment, case when x.user_id = r.decided_by then r.closed_at end at from public._cfs_approvers(t) x
             union all select 9::smallint, r.decided_by_name, case when r.status = 'Rejected' then 'Rejected' else 'Approved' end, r.comment, r.closed_at where r.decided_by is not null and not exists (select 1 from public._cfs_approvers(t) x where x.user_id = r.decided_by)) z) p))
      order by (r.status = 'Waiting') desc, case when r.status = 'Waiting' then r.sent_at end, r.sent_at desc), '[]'::jsonb)
    from r join public.cfs_invoices i on i.id = r.invoice_id left join public.cfs_job_orders j on j.id = i.job_order_id
   where r.rn = 1 and i.deleted_at is null and (p_invoice is not null or r.status = 'Waiting' or r.sent_at > now() - interval '120 days'));
end $f$;

-- for the bell, Home and the invoice list: where each proforma stands, without its figures
create function public.cfs_proforma_states() returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); v_me boolean := coalesce(public._cfs_is_approver(), false);
begin
  if not v_me and not coalesce(public.cfs_ok(t, 'cfs.invoices.view'), false) then return jsonb_build_object('approver', false, 'rows', '[]'::jsonb); end if;
  return jsonb_build_object('approver', v_me, 'rows', coalesce((select jsonb_agg(jsonb_build_object('invoice_id', i.id, 'cfs', i.partner_code, 'status', a.status))
    from public.cfs_invoices i left join lateral (select x.status from public.cfs_invoice_approvals x where x.invoice_id = i.id order by x.sent_at desc limit 1) a on true
   where i.tenant_id = t and i.status = 'draft' and i.deleted_at is null and i.approved_at is null), '[]'::jsonb));
end $f$;

create function public.cfs_approvers_info() returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id();
begin
  if not coalesce(public._cfs_is_approver(), false) and not coalesce(public.cfs_ok(t, 'cfs.invoices.view'), false) and not coalesce(public.cfs_ok(t, 'cfs.settings.view'), false) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object('approvers', (select coalesce(jsonb_agg(jsonb_build_object('id', user_id, 'name', name) order by sort, name), '[]'::jsonb) from public._cfs_approvers(t)),
    'admins', case when public.is_admin() then (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name), '[]'::jsonb) from public.memberships m join public.profiles p on p.id = m.user_id and p.status = 'Active' where m.tenant_id = t and m.role = 'admin') else '[]'::jsonb end);
end $f$;

create function public.cfs_approvers_set(p_users uuid[]) returns void language plpgsql security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); u uuid; n int := 0; v_was text; v_now text;
begin
  if not public.is_admin() or not public.is_fedrex_tenant(t) then raise exception 'Only an Admin can change the approvers.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(cardinality(p_users), 0) = 0 then raise exception 'Pick at least one approver.' using errcode = 'check_violation'; end if;
  foreach u in array p_users loop
    if u is null or not exists (select 1 from public.memberships m join public.profiles p on p.id = m.user_id and p.status = 'Active' where m.user_id = u and m.tenant_id = t and m.role = 'admin') then
      raise exception 'An approver must be an active Admin of this company.' using errcode = 'check_violation'; end if;
  end loop;
  delete from public.cfs_approvers where tenant_id = t and user_id <> all (p_users);
  foreach u in array p_users loop
    n := n + 1;
    insert into public.cfs_approvers (tenant_id, user_id, sort) values (t, u, n) on conflict (tenant_id, user_id) do update set sort = excluded.sort;
  end loop;
end $f$;

-- a page opened before the new one was there
create or replace function public.cfs_decide_proforma(p_id uuid, p_ok boolean, p_note text default null) returns void language plpgsql security definer set search_path to 'public' as $f$
begin raise exception 'Load the page again: proformas are now decided under Invoice approvals.' using errcode = 'check_violation'; end $f$;

create trigger cfs_approvers_audit after insert or update or delete on public.cfs_approvers for each row execute function public.audit_row_change();
create trigger cfs_invoice_approvals_audit after insert or update or delete on public.cfs_invoice_approvals for each row execute function public.audit_row_change();

revoke all on function public._cfs_approvers(uuid), public._cfs_is_approver(), public._cfs_approvers_words(uuid), public._cfs_approval_on(uuid), public._cfs_proforma_says(uuid), public._cfs_proforma_event(uuid, text, text), public.cfs_proforma_changed(),
  public.cfs_proforma_send(uuid, text), public.cfs_proforma_decide(uuid, boolean, text, text), public.cfs_proforma_take_back(uuid), public.cfs_proforma_approvals(uuid), public.cfs_proforma_states(), public.cfs_approvers_info(), public.cfs_approvers_set(uuid[])
  from public, anon, authenticated;
grant execute on function public.cfs_proforma_send(uuid, text), public.cfs_proforma_decide(uuid, boolean, text, text), public.cfs_proforma_take_back(uuid), public.cfs_proforma_approvals(uuid), public.cfs_proforma_states(), public.cfs_approvers_info(),
  public.cfs_approvers_set(uuid[]) to authenticated;
insert into public._functions_before (migration, signature, body) values (3916, '(done)', 'select 1');
notify pgrst, 'reload schema';
