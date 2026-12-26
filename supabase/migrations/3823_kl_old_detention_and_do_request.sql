-- A second run stops here and changes nothing; 3823_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3823 and signature = '(done)') then raise exception '3823 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3823 (docs/KINETIC_PORTAL_RULES.md, rules 5 and 6, 26 Dec 2026): an unpaid old detention invoice holds the customer's next DO, NVOCC and freight; the customer asks for the DO on the portal. After 3822.
-- An Admin lets a DO out: NVOCC with "Pass" on the Release card and a reason; freight with the early DO release and its reason. A newer detention invoice is asked for again.
-- Old = our own invoice, made before today, on another booking. Invoices from before the ERP count as paid, as in 3521.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
insert into public._functions_before (migration, signature, body)
select 3823, 'public.' || p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = '_kl_do_ask_state' on conflict do nothing;

create or replace function public._kl_old_detention(p_tenant uuid, p_party uuid, p_not_booking uuid, p_not_ff uuid) returns table(invoice_id uuid) language sql stable security definer set search_path to 'public' as $$
  select i.id from public.invoices i
   where p_party is not null and public._kl_portal_on(p_tenant) and i.tenant_id = p_tenant and i.party_id = p_party and i.type = 'AR' and i.made_in_erp and i.deleted_at is null and not coalesce(i.is_test, false) and i.doc_kind in ('Proforma', 'Tax Invoice', 'Debit Note') -- a bill stays a proforma until it is paid
     and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Paid') and i.cancelled_at is null and coalesce(i.zoho_status, '') <> 'Paid' and i.paid_at is null
     and (i.booking_id is not null or i.ff_shipment_id is not null) and i.booking_id is distinct from coalesce(p_not_booking, '00000000-0000-0000-0000-000000000000') and i.ff_shipment_id is distinct from coalesce(p_not_ff, '00000000-0000-0000-0000-000000000000')
     and public.kl_local_date(i.created_at) < public.kl_local_date(now())
     and (exists (select 1 from public.dnd_billing d where d.invoice_id = i.id and coalesce(d.status, '') <> 'cancelled')
       or (select bool_and(l.particulars ~* '\m(detention|demurrage)\M') from public.invoice_lines l where l.invoice_id = i.id and nullif(btrim(l.particulars), '') is not null)) -- a waiver line names it too
     and public._invoice_balance(i.id) > 0.005 $$;

select pg_temp.swap(3823, 'public._kl_release_rows(uuid)', $a$ why, (select line_do_none_by from c) who) x where b.imp)$a$, $b$ why, (select line_do_none_by from c) who) x where b.imp
    union all -- 3823: detention of this customer on an earlier booking
    select 9, 'olddet:' || i.id, 'money', false, true, false, 'Old detention', 'Detention invoice ' || coalesce(i.erp_ref, i.invoice_no, '') || ' on an earlier booking is not paid.', null, '{}'
      from b join public.bookings y on y.id = b.id cross join lateral public._kl_old_detention(b.tenant_id, public.try_uuid(y.booking_party_id), b.id, null) z join public.invoices i on i.id = z.invoice_id where b.imp and not b.tst)$b$);
-- a pass given before this rule does not cover it: the Admin has to have seen the line
select pg_temp.swap(3823, 'public._kl_release_rows(uuid)', $a$(o.covers is null or $a$, $b$((o.covers is null and r.ord <> 9) or $b$, 2);

select pg_temp.swap(3823, 'public._kl_do_problem_portal(uuid)', $a$ case when bool_or(key = 'hbl') then$a$, $b$ case when bool_or(key like 'olddet:%') then 'Payment is pending on an earlier invoice.' end, case when bool_or(key = 'hbl') then$b$);
select pg_temp.swap(3823, 'public._kl_do_problem_portal(uuid)', $a$bool_or(key not like 'inv:%' and key <> 'hbl')$a$, $b$bool_or(key not like 'inv:%' and key not like 'olddet:%' and key <> 'hbl')$b$);

select pg_temp.swap(3823, 'public._rks_do_block_reason(uuid)', $a$      v := v || 'The House BL is not marked Prepaid or Collect on the booking.'::text;
    end if;$a$, $b$      v := v || 'The House BL is not marked Prepaid or Collect on the booking.'::text;
    end if;
    v := v || array(select 'Detention invoice ' || coalesce(i.erp_ref, i.invoice_no, '') || ' on an earlier booking is not paid.' from public.ff_shipments s cross join lateral public._kl_old_detention(v_t, coalesce(public.try_uuid(s.booking_party_id::text), public.try_uuid(s.customer_id::text)), null, s.id) z -- 3823
                      join public.invoices i on i.id = z.invoice_id where s.id = p_ff and s.booking_type = 'Import' and not coalesce(s.is_test, false) order by i.created_at);$b$);
-- freight: the Admin's early release covers the detention of that day, not a later one
select pg_temp.swap(3823, 'public._portal_do_wait(uuid)', $a$)), '') from (select$a$, $b$),
      (select 'Detention invoice ' || string_agg(coalesce(i.erp_ref, i.invoice_no, ''), ', ' order by i.created_at) || ' on an earlier booking is not paid, and it was made after an Admin released the DO.' -- 3823
         from public.ff_shipments s cross join lateral public._kl_old_detention(s.tenant_id, coalesce(public.try_uuid(s.booking_party_id::text), public.try_uuid(s.customer_id::text)), null, s.id) z
         join public.invoices i on i.id = z.invoice_id where s.id = p_ff and s.booking_type = 'Import' and not coalesce(s.is_test, false) and i.created_at > r.at)), '') from (select$b$);

-- NVOCC invoices from before the ERP count as paid (3521), on the portal too: nothing to pay, no payment report and no reminder
create or replace function public._kl_old_paid(p_inv uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.invoices i where i.id = p_inv and not coalesce(i.made_in_erp, false) and i.ff_shipment_id is null and public._kl_portal_on(i.tenant_id)) $$;
select pg_temp.swap(3823, 'public.rks_portal_payable()', $a$case when i.paid_at is not null then 0$a$, $b$case when i.paid_at is not null or public._kl_old_paid(i.id) then 0$b$);
select pg_temp.swap(3823, 'public.rks_portal_report_payments(jsonb,date,text,text)', $a$    if i.paid_at is not null then raise$a$, $b$    if i.paid_at is not null or public._kl_old_paid(i.id) then raise$b$);
select pg_temp.swap(3823, 'public.portal_send_reminders(date)', $a$and not public._portal_invoice_unapproved(x.id) loop$a$, $b$and not public._portal_invoice_unapproved(x.id) and not public._kl_old_paid(x.id) loop /* 3823 */$b$);

-- may the customer ask for the DO or send the SI now, and did they ask already
create or replace function public._kl_do_ask_state(p_booking uuid, p_ff uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$
  with x as (
    select b.direction = 'Import' and not coalesce(b.cancelled, false) and not public._kl_closed(b.id) and not public._kl_portal_do_sent(b.id) open,
           -- a request that staff marked as seen still waits for the DO
           exists (select 1 from public.approvals a where a.entity_type = 'portal_do_request' and a.booking_id = b.id and a.tenant_id = b.tenant_id and a.status in ('Pending', 'Approved')
                     and not exists (select 1 from public.kl_portal_docs d where d.booking_id = b.id and d.slot = 'DO' and d.sent_at >= a.requested_at)
                     and coalesce(a.payload ->> 'party_id', public.rks_portal_party()::text) = public.rks_portal_party()::text) asked -- not what an earlier booking party asked
      from public.bookings b where b.id = p_booking and b.id in (select public._kl_portal_mine())
    union all
    select f.booking_type = 'Import' and not coalesce(f.lc_closed, false) and f.closed_at is null and coalesce(f.workflow_status, '') <> 'Cancelled' and not public._portal_do_sent(f.id),
           exists (select 1 from public.portal_threads t where t.ff_shipment_id = f.id and t.tenant_id = f.tenant_id and t.status = 'Open' and t.topic = 'Delivery order wanted for ' || f.ref and t.party_id = public.rks_portal_party())
      from public.ff_shipments f where f.id = p_ff and public._kl_portal_on(f.tenant_id) and public.rks_portal_owns_ff(f.id))
  select jsonb_build_object('can_request_do', coalesce((select x.open and not x.asked from x), false) and public.portal_role_can('requests'), 'do_requested', coalesce((select x.open and x.asked from x), false),
    -- the same tests as in kl_portal_send_si
    'can_send_si', public.portal_role_can('requests') and coalesce(
      (select not public._kl_closed(b.id) and not coalesce(b.cancelled, false) and coalesce(b.workflow_status, '') <> 'Cancelled' and not public._kl_bl_issued(b.id) from public.bookings b where b.id = p_booking and b.id in (select public._kl_portal_mine())),
      (select not coalesce(f.lc_closed, false) and f.closed_at is null and coalesce(f.workflow_status, '') <> 'Cancelled' and not public._portal_hbl_issued(f.id) from public.ff_shipments f where f.id = p_ff and public._kl_portal_on(f.tenant_id) and public.rks_portal_owns_ff(f.id)), false)) $$;

create or replace function public.kl_portal_request_do(p_ref text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); s jsonb; v_who text; v_ref text; u uuid;
begin
  if public.rks_portal_party() is null or not public._kl_portal_on(v_t) then raise exception 'Portal logins only.' using errcode = 'insufficient_privilege'; end if;
  if not public.portal_role_can('requests') then raise exception 'Your login cannot send requests. Ask your company Admin.' using errcode = 'insufficient_privilege'; end if;
  perform 1 from public.bookings b where b.booking_ref = btrim(p_ref) and b.id in (select public._kl_portal_mine()) for update; -- two presses at once
  s := public.rks_portal_shipment(btrim(p_ref));
  if s is null then raise exception 'That shipment was not found.' using errcode = 'no_data_found'; end if;
  if s ->> 'direction' is distinct from 'Import' then raise exception 'A delivery order is for import shipments.' using errcode = 'restrict_violation'; end if;
  if (s ->> 'do_requested')::boolean then raise exception 'You have asked for this DO already. We are working on it.' using errcode = 'restrict_violation'; end if;
  if (case when s ->> 'kind' = 'nvocc' then public._kl_portal_do_sent((s ->> 'id')::uuid) else public._portal_do_sent((s ->> 'id')::uuid) end) then raise exception 'The DO is on your portal already.' using errcode = 'restrict_violation'; end if;
  if not coalesce((s ->> 'can_request_do')::boolean, false) then raise exception 'This booking is closed.' using errcode = 'restrict_violation'; end if;
  v_ref := s ->> 'ref';
  if s ->> 'kind' = 'nvocc' then
    v_who := coalesce((select nullif(btrim(name), '') from public.profiles where id = auth.uid()), 'Portal user');
    insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
    values (v_t, 'portal_do_request', s ->> 'id', (s ->> 'id')::uuid, v_ref, 'Delivery order wanted for ' || v_ref || ', from the customer portal', v_who, 'Pending', jsonb_build_object('portal_kind', 'customer', 'party_id', public.rks_portal_party(), 'agent_id', null));
    -- Admins hear of it as of any request; the DO desk too
    for u in select a from public._portal_alert(v_t, 'kl.do_desk.use') a where not exists (select 1 from public.memberships m where m.user_id = a and m.tenant_id = v_t and m.role = 'admin') loop
      perform public.notify_user(v_t, u, 'approval_waiting', 'DO wanted for ' || v_ref, 'The customer asks for the delivery order.', '/documents?tab=do');
    end loop;
    perform public._portal_note(v_t, public.rks_portal_party(), auth.uid(), 'Asked for the delivery order', v_ref);
  else
    perform public.portal_new_thread(v_ref, 'Delivery order wanted for ' || v_ref, 'Please send the delivery order.', '[]', null);
  end if;
  return '{"ok": true}'::jsonb;
end $$;

-- for the DO desk: the bookings whose customer still waits for the DO they asked for. Desk staff need no Approvals tick for it
create or replace function public.kl_do_asked() returns table(booking_id uuid) language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
begin
  if public._portal_fenced() or not (public.is_admin() or public.can('kl.do_desk.use')) then raise exception 'Not allowed' using errcode = 'insufficient_privilege'; end if;
  return query select distinct a.booking_id from public.approvals a
   where a.tenant_id = public.auth_tenant_id() and a.entity_type = 'portal_do_request' and a.payload ->> 'portal_kind' = 'customer' and a.status in ('Pending', 'Approved') and a.booking_id is not null and public._kl_portal_on(a.tenant_id)
     and not exists (select 1 from public.kl_portal_docs d where d.booking_id = a.booking_id and d.slot = 'DO' and d.sent_at >= a.requested_at);
end $$;

-- "seen" by staff is not an answer to the customer: they hear when the DO is sent, or when the request is turned down with a reason
select pg_temp.swap(3823, 'public.tg_portal_request_decided()', $a$  v_type := case when new.entity_type in ('portal_gate_event', 'portal_survey') then 'gate_move'$a$, $b$  if new.entity_type = 'portal_do_request' and new.status = 'Approved' and v_kind = 'customer' and public._kl_portal_on(new.tenant_id) then return new; end if; -- 3823
  v_type := case when new.entity_type in ('portal_gate_event', 'portal_survey') then 'gate_move'$b$);

revoke all on function public._kl_old_detention(uuid, uuid, uuid, uuid), public._kl_old_paid(uuid), public._kl_do_ask_state(uuid, uuid) from public, anon, authenticated;
revoke all on function public.kl_portal_request_do(text), public.kl_do_asked() from public, anon;
grant execute on function public.kl_portal_request_do(text), public.kl_do_asked() to authenticated;
insert into public._functions_before (migration, signature, body) values (3823, '(done)', 'select 1');
notify pgrst, 'reload schema';
