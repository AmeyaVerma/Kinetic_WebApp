-- 3383 (RKS audit F187). One list of where each delivery order stands and whose turn it is: RKS sea imports from 10 days before arrival until every container
-- is back. Only yes, no and dates; no amount and no invoice number. Everybody who may see a booking's Lifecycle may read it (Sudarshan, Chitra, Dhananjay, admins).
-- profiles.known_as: how the office calls a colleague ("Sudarshan sir"), used in "Waiting on" and the greeting; empty means the first name.
-- The screen works out "Waiting on" from these facts (src/lib/deliveryOrders.ts). Nothing here releases a DO: that stays the Lifecycle step with its block.
alter table public.profiles add column if not exists known_as text;
create or replace function public.rks_delivery_orders() returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); v_day date := (now() at time zone 'Asia/Kolkata')::date; v_people jsonb; v_rows jsonb;
begin
  if v_t is null or auth.uid() is null or not public.is_rks_tenant(v_t) or public.auth_role() in ('customer', 'agent') or not (public.is_admin() or public.can('rb.lifecycle.view')) then
    raise exception 'You cannot open the delivery orders.' using errcode = 'insufficient_privilege'; end if;
  select jsonb_object_agg(l, jsonb_build_object('id', p.id, 'name', p.name, 'known_as', p.known_as)) into v_people
    from unnest(array['documents', 'accounts', 'containers']) l left join public.profiles p on p.id = public._work_person(v_t, l);
  with days as materialized (select x.ff_id, min(x.started_on) started, min(x.last_day) filter (where x.returned_on is null and x.started_on is not null) last_day, count(*) filter (where x.container_id is not null) n, count(x.returned_on) filter (where x.container_id is not null) back
                               from public._container_days(v_t, false) x group by 1),
  f as materialized (
    select s.id, s.ref, s.customer_name, coalesce(s.pod_eta, s.eta)::date eta, coalesce(s.on_hold, false) on_hold, s.hold_reason, s.number_of_containers, s.size_of_container, d.started, d.last_day, d.n, d.back
      from public.ff_shipments s left join days d on d.ff_id = s.id
     where s.tenant_id = v_t and s.booking_type = 'Import' and s.mode ilike 'sea%' and s.deleted_at is null and not coalesce(s.is_test, false) and s.parent_id is null
       and not coalesce(s.lc_closed, false) and s.closed_at is null and coalesce(s.workflow_status, '') <> 'Cancelled'
       and not (coalesce(s.on_hold, false) and coalesce(s.hold_reason, '') ~* 'cancel|re-?use|resued')
       and (coalesce(s.pod_eta, s.eta)::date <= v_day + 10 or d.started is not null) and not (coalesce(d.n, 0) > 0 and d.n = d.back)),
  tk as materialized (
    select k.ff_shipment_id id, max(k.done_on) filter (where l.code = 'imp_do_received') do_in, max(k.done_on) filter (where l.code = 'imp_do_release_cha') do_out, max(k.done_on) filter (where l.code = 'imp_discharged') landed
      from public.ff_lifecycle_ticks k join public.lifecycle_steps l on l.id = k.step_id join f on f.id = k.ff_shipment_id
     where k.unticked_at is null and not coalesce(k.skipped, false) and l.code in ('imp_do_received', 'imp_do_release_cha', 'imp_discharged') group by 1)
  select jsonb_agg(jsonb_build_object('id', f.id, 'ref', f.ref, 'customer', f.customer_name, 'eta', f.eta, 'arrived_on', coalesce(c.landed, tk.landed), 'boxes', c.boxes,
      'line_inv_on', p.local_on, 'line_freight_on', p.freight_on, 'missing', to_jsonb(m.missing), 'prepaid', w.why like '%HBL says Prepaid%', 'approval', a.waiting, 'unsent', a.unsent,
      'paid', w.why = '' or (cardinality(m.missing) = 0 and w.why not like '%Payment is still pending%'), 'credit_wait', w.why like '%credit note%', 'may_release', w.why = '',
      'line_paid_on', public._line_paid_on(f.id), 'line_paid_mark', exists (select 1 from public.ff_line_paid z where z.ff_shipment_id = f.id),
      'do_in_on', coalesce(tk.do_in, dd.on_day), 'do_out_on', tk.do_out, 'last_free_day', f.last_day, 'started', f.started is not null, 'n', coalesce(f.n, 0), 'back', coalesce(f.back, 0),
      'on_hold', f.on_hold, 'hold_reason', f.hold_reason) order by f.eta nulls last, f.ref) into v_rows
    from f left join tk on tk.id = f.id
    cross join lateral (select coalesce(string_agg(g.k || 'X' || g.s, ', ' order by g.s), nullif(btrim(coalesce(f.number_of_containers::text, '')), '') || coalesce('X' || nullif(left(btrim(f.size_of_container), 2), ''), '')) boxes, min(g.d) landed
                          from (select count(*) k, coalesce(nullif(left(btrim(ct.size_type), 2), ''), '?') s, min(ct.discharged_on) d from public.ff_containers ct where ct.ff_shipment_id = f.id group by 2) g) c
    cross join lateral (select min((x.created_at at time zone 'Asia/Kolkata')::date) filter (where x.kind = 'local') local_on, min((x.created_at at time zone 'Asia/Kolkata')::date) filter (where x.kind = 'freight') freight_on
                          from public.sales_purchase_docs x where x.ff_shipment_id = f.id and x.removed_at is null) p
    cross join lateral (select min((x.uploaded_at at time zone 'Asia/Kolkata')::date) on_day from public.ff_doc_files x where x.ff_shipment_id = f.id and x.slot = 'DO' and x.deleted_at is null) dd
    -- a Prepaid HBL has no freight invoice to make: it only needs an admin's release
    cross join lateral (select array_remove(public._rks_sales_missing(f.id), 'prepaid') missing) m
    cross join lateral (select public._rks_do_block_reason(f.id) why) w
    cross join lateral (select coalesce(bool_or(q.st = 'Waiting'), false) waiting, coalesce(bool_or(q.st is distinct from 'Waiting' and q.st is distinct from 'Approved' and public._rks_appr_on(v_t, 'Proforma') and q.after_rule), false) unsent
                          from (select (select r.status from public.rks_invoice_approvals r where r.invoice_id = i.id order by r.sent_at desc limit 1) st, i.created_at >= (select g.starts_at from public._rks_appr_rules(v_t) g) after_rule
                                  from public.invoices i where i.ff_shipment_id = f.id and i.type = 'AR' and i.deleted_at is null and i.doc_kind = 'Proforma' and i.made_in_erp and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Paid')) q) a;
  return jsonb_build_object('people', v_people, 'rows', coalesce(v_rows, '[]'::jsonb), 'may_mark_paid', public.is_admin() or public.can('acc.receipts.use'), 'may_release', public.is_admin() or public.can('rb.lifecycle.use'));
end $function$;
revoke all on function public.rks_delivery_orders() from public, anon;
grant execute on function public.rks_delivery_orders() to authenticated;

-- "Remind": tells the colleague whose turn it is, at most once a day for a booking. No task is made and nothing goes outside the office.
create or replace function public.rks_do_remind(p_ff uuid, p_lane text) returns text language plpgsql security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); s public.ff_shipments%rowtype; v_who uuid; v_me text;
begin
  if v_t is null or not public.is_rks_tenant(v_t) or public.auth_role() in ('customer', 'agent') or not (public.is_admin() or public.can('rb.lifecycle.view')) then raise exception 'You cannot open the delivery orders.' using errcode = 'insufficient_privilege'; end if;
  if p_lane not in ('documents', 'accounts', 'containers') then raise exception 'Choose who to remind.' using errcode = 'restrict_violation'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = v_t and deleted_at is null and closed_at is null;
  if not found then raise exception 'That booking is not open.' using errcode = 'no_data_found'; end if;
  v_who := public._work_person(v_t, p_lane);
  if v_who is null then raise exception 'Nobody holds that job. An Admin sets it on Permissions.' using errcode = 'no_data_found'; end if;
  if v_who = auth.uid() then raise exception 'It is your own turn.' using errcode = 'restrict_violation'; end if;
  insert into public.ff_told (ff_shipment_id, what, told) values (p_ff, 'remind:' || p_lane || ':' || to_char(now() at time zone 'Asia/Kolkata', 'YYYYMMDD'), v_who) on conflict do nothing;
  if not found then return 'already'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform public.notify_user(v_t, v_who, 'next_move', 'Reminder: the DO of ' || s.ref || ' waits for you', coalesce(v_me, 'A colleague') || ' asked. Delivery orders shows what is needed.', '/delivery-orders');
  return 'sent';
end $function$;
revoke all on function public.rks_do_remind(uuid, text) from public, anon;
grant execute on function public.rks_do_remind(uuid, text) to authenticated;
