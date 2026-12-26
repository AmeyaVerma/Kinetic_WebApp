-- A second run stops here and changes nothing; 3645_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3645 and signature = '(done)') then raise exception '3645 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3645 What customers owe: one figure at Kinetic too (B4), by the switch owed_one_figure. RKS and Fedrex get what they got.
--   _rks_owed gains booking_id and booking_ref (NVOCC) at the end; the other columns keep their name and order. The result type changes, so it is dropped and made again with the same rights.
--   A debit note that stands on its own (detention, repair) is owed too; one against an invoice is already in that invoice's balance. The old imported drafts stay paid.
--   Home, Invoicing, Finance, the monthly pack and the Company report all read it. What agents owe on their statements is given apart, to Admins only, and is never in the total.
create or replace function pg_temp.swap(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int; i int; -- pairs: the text as it stands (exactly once), the text in its place
begin
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  for i in 1 .. array_length(p, 1) / 2 loop
    n := (length(d) - length(replace(d, p[2 * i - 1], ''))) / length(p[2 * i - 1]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[2 * i - 1], 80); end if;
    d := replace(d, p[2 * i - 1], p[2 * i]);
  end loop;
  execute d;
end $s$;

-- the NVOCC booking of an invoice made without one: a repair or detention billed for a container
create function public._kl_doc_booking(p_inv uuid) returns uuid language sql stable security definer set search_path to 'public' as $f$
  select coalesce((select e.returned_on_booking_id from public.mnr_estimates e where e.recovery_invoice_id = p_inv limit 1),
                  (select min(d.booking_id::text)::uuid from public.dnd_billing d where d.invoice_id = p_inv and d.status <> 'cancelled' having count(distinct d.booking_id) = 1)) $f$;
revoke all on function public._kl_doc_booking(uuid) from public, anon, authenticated;

do $m$
declare d text := pg_get_functiondef('public._rks_owed(uuid)'::regprocedure); x text[]; i int; p text[] := array[
  'days_late integer)', 'days_late integer, booking_id uuid, booking_ref text)',
  'i.ff_shipment_id, i.zoho_invoice_id,', $b$i.ff_shipment_id, case when i.ff_shipment_id is null and public.kl_tenant(p_tenant) and public.feature_on(p_tenant, 'owed_one_figure') then coalesce(i.booking_id, public._kl_doc_booking(i.id)) end bk, i.zoho_invoice_id,$b$,
  $a$or i.doc_kind = 'Proforma' and i.made_in_erp$a$, $b$or i.doc_kind = 'Debit Note' and i.made_in_erp and i.locked_at is not null and i.against_invoice_id is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and public.kl_tenant(p_tenant) and public.feature_on(p_tenant, 'owed_one_figure') or i.doc_kind = 'Proforma' and i.made_in_erp$b$,
  'inr, e.ff_shipment_id
      from erp e', 'inr, e.ff_shipment_id, e.bk
      from erp e',
  'then z.ff_shipment_id end
      from z)', 'then z.ff_shipment_id end, null
      from z)',
  'coalesce(a.due_date, a.invoice_date), 0)', 'coalesce(a.due_date, a.invoice_date), 0), a.bk, (select b.booking_ref from public.bookings b where b.id = a.bk)'];
begin
  insert into public._functions_before (migration, signature, body) values (3645, 'owed', d);
  for i in 1 .. array_length(p, 1) / 2 loop
    if (length(d) - length(replace(d, p[2 * i - 1], ''))) / length(p[2 * i - 1]) <> 1 then raise exception '3645: _rks_owed is not as expected near: %', left(p[2 * i - 1], 60); end if;
    d := replace(d, p[2 * i - 1], p[2 * i]);
  end loop;
  drop function public._rks_owed(uuid);
  execute d;
end $m$;
revoke all on function public._rks_owed(uuid) from public, anon, authenticated;
grant execute on function public._rks_owed(uuid) to service_role;

select pg_temp.swap(3645, 'public.rks_customers_owe(boolean)', $a$not public.is_rks_tenant(v_t) then return null$a$, $b$not public.feature_on(v_t, 'owed_one_figure') then return null$b$,
  $a$select x.*, s.ref booking_ref from public._rks_owed(v_t) x$a$, $b$select x.doc_id, x.src, x.part, x.doc_no, x.doc_kind, x.party_id, x.party, x.doc_date, x.due_date, x.currency, x.balance, x.inr, x.ff_shipment_id, x.days_late, x.booking_id nv_id, coalesce(s.ref, x.booking_ref) booking_ref from public._rks_owed(v_t) x$b$,
  $a$'ref', o.booking_ref, 'days', o.days_late)$a$, $b$'ref', o.booking_ref, 'days', o.days_late) || case when o.nv_id is null then '{}'::jsonb else jsonb_build_object('nv', o.nv_id) end$b$,
  $a$    into v from c;
$a$, $b$    into v from c;
  if not public.is_rks_tenant(v_t) then -- 3645: the parts in their own currency, freight and NVOCC, and for Admins what agents owe on their statements
    v := v || (select jsonb_build_object('by_currency', coalesce(jsonb_object_agg(q.currency, q.b), '{}'::jsonb)) from (select x.currency, sum(x.balance) b from public._rks_owed(v_t) x where x.part <> 'group' and (v_all or x.src = 'erp') group by 1) q)
           || (select jsonb_build_object('nvocc', jsonb_build_object('n', count(*) filter (where x.booking_id is not null), 'inr', coalesce(sum(x.inr) filter (where x.booking_id is not null), 0)),
                                         'freight', jsonb_build_object('n', count(*) filter (where x.ff_shipment_id is not null), 'inr', coalesce(sum(x.inr) filter (where x.ff_shipment_id is not null), 0))) from public._rks_owed(v_t) x where x.part <> 'group' and (v_all or x.src = 'erp'));
    if public.kl_tenant(v_t) and public.kl_sees_profit() then
      v := v || (select jsonb_build_object('agents', jsonb_build_object('n', count(*), 'inr', coalesce(sum(q.inr), 0), 'rows', coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'ref', q.ref, 'agent', q.agent, 'month', q.month, 'currency', q.currency, 'balance', q.o, 'inr', q.inr) order by q.month, q.agent), '[]'::jsonb)))
        from (select e.id, e.ref, a.name agent, e.month, e.currency, public._kl_settlement_open(e.id) o, round(public._kl_settlement_open(e.id) * public._kl_fx_near(v_t, e.currency, (e.month + interval '1 month - 1 day')::date), 2) inr
                from public.kl_settlements e left join public.agents a on a.id = e.agent_id where e.tenant_id = v_t and e.status in ('sent', 'finalised')) q where q.o > 0);
    end if;
  end if;
$b$);

select pg_temp.swap(3645, 'public._fin_core_fin_open_receivables(text,date)', $a$and not public.is_rks_tenant(i.tenant_id)$a$, $b$and not public.feature_on(i.tenant_id, 'owed_one_figure')$b$,
  $a$|| ':zoho_invoice:' || o.doc_id)::uuid end, o.ff_shipment_id, s.ref,$a$, $b$|| ':zoho_invoice:' || o.doc_id)::uuid end, coalesce(o.ff_shipment_id, o.booking_id), coalesce(s.ref, o.booking_ref),$b$,
  $a$   where t.id = any(v_t) and public.is_rks_tenant(t.id)$a$, $b$   where t.id = any(v_t) and public.feature_on(t.id, 'owed_one_figure') and (public._fin_part() = '' or public._fin_part() = 'nvocc' and o.booking_id is not null or public._fin_part() = 'freight' and o.ff_shipment_id is not null)$b$);
-- no history is kept of what stood open on an older day, so there is no figure to compare with
select pg_temp.swap(3645, 'public._fin_core_fin_owner_figures(text,date)', $a$where public.is_rks_tenant(t)) then od1 := 'null'::jsonb; pay1 := 'null'::jsonb; end if;$a$,
  $b$where public.feature_on(t, 'owed_one_figure')) then od1 := 'null'::jsonb; end if;
  if exists (select 1 from unnest(v_t) t where public.is_rks_tenant(t) or public._fin_nv(t)) then pay1 := 'null'::jsonb; end if;$b$);
select pg_temp.swap(3645, 'public.fin_staff_ar(text,date,date)', $a$when coalesce(o.due_date, o.doc_date) < v_today then 'Overdue' else 'Pending' end,
           case when o.src = 'erp' or v_zb then s.ref end::text$a$, $b$when coalesce(o.due_date, o.doc_date) < v_today then 'Overdue' else 'Pending' end,
           case when o.src = 'erp' or v_zb then coalesce(s.ref, o.booking_ref) end::text$b$,
  $a$         s.ref::text, e2.ff_shipment_id$a$, $b$         coalesce(s.ref, case when public.kl_tenant(v_t) and public.feature_on(v_t, 'owed_one_figure') then (select b.booking_ref from public.invoices q join public.bookings b on b.id = coalesce(q.booking_id, public._kl_doc_booking(q.id)) where q.id = e2.id) end)::text, e2.ff_shipment_id$b$);
select pg_temp.swap(3645, 'public.monthly_pack(date)', $a$if public.is_rks_tenant(v_t) then -- 3361$a$, $b$if public.feature_on(v_t, 'owed_one_figure') then -- 3361$b$);
select pg_temp.swap(3645, 'public.md_company_report()', $a$'inr', round(o.inr), 'ff', o.ff_shipment_id)$a$, $b$'inr', round(o.inr), 'ff', coalesce(o.ff_shipment_id, o.booking_id))$b$);

insert into public._functions_before (migration, signature, body) values (3645, '(done)', 'select 1');
notify pgrst, 'reload schema';
