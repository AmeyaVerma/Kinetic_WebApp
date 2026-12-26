-- A second run stops here and changes nothing; 3700_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3700 and signature = '(done)') then raise exception '3700 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3700 My work today at Kinetic (E1: S3, M27; audit F167, F182, F190), the NVOCC half. One read-only answer with the FACTS of every open NVOCC booking: dates, yes and no, and what a
-- release still waits for. The rules that turn them into lines are in src/lib/klWork.ts. What holds a BL or a DO comes from the one release rule (_kl_release_rows, 3521), the stage and
-- the date to ask for from _kl_stages (3563), an approval from kl_bl_checks (3500): nothing is decided a second time here. No amount, buy, slot cost or profit is in the answer.
-- Switch: my_work. While it is off, and for every other company, the answer is a refusal and the old Home stays.
create or replace function public.kl_my_work() returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); v_day date := public.kl_local_date(now()); v_people jsonb; v_rows jsonb; v_rep jsonb := '[]'; v_tax jsonb := '[]';
begin
  if v_t is null or auth.uid() is null or not public.kl_tenant(v_t) or not public._kl_feature(v_t, 'my_work') or public._portal_fenced() or not public.is_staff() or not public.can_read_nvocc() then
    raise exception 'You cannot open this list.' using errcode = 'insufficient_privilege'; end if;
  select jsonb_object_agg(l, jsonb_build_object('id', p.id, 'name', p.name, 'known_as', p.known_as)) into v_people
    from unnest(array['documents', 'accounts', 'containers']) l left join public.profiles p on p.id = public._work_person(v_t, l);
  with b as materialized (
    select x.*, s.stage_no, s.held, s.ask, s.boxes nb from public._kl_stages(v_t, null) s join public.bookings x on x.id = s.booking_id
     where not s.closed and s.stage_no < 7 and not coalesce(x.cancelled, false) and not coalesce(x.voided, false) and not coalesce(x.is_test, false))
  select jsonb_agg(jsonb_build_object('id', b.id, 'ref', b.booking_ref, 'dir', b.direction, 'pol', b.pol, 'pod', b.pod,
      'customer', coalesce(nullif(btrim(b.booking_party_name), ''), nullif(btrim(b.consignee), '')),
      'etd', public.kl_local_date(b.etd), 'eta', public.kl_local_date(b.eta), 'gate_open', public.kl_local_date(b.planned_gate_open), 'stage', b.stage_no, 'held', b.held, 'ask', b.ask,
      'boxes', b.nb, 'qty', coalesce(b.container_qty, 0), 'old_hbl', nullif(btrim(coalesce(b.hbl_no, '')), '') is not null,
      'cro', exists (select 1 from public.cro_documents c where c.booking_id = b.id and c.voided_at is null and c.status = 'Issued'),
      'ticks', (select coalesce(jsonb_agg(m.key), '[]') from public.booking_milestones m where m.booking_id = b.id and m.completed_at is not null and m.key like 'lc\_%'),
      'arrived', case when b.direction = 'Import' then (select min(coalesce(public._kl_box_date(b.id, c.id, c.container_no, 'discharge'), public._kl_box_date(b.id, c.id, c.container_no, 'port_in')))
                                                           from public.booking_containers k join public.containers c on c.id = k.container_id where k.booking_id = b.id) end,
      -- the two papers of an import that the Tax Invoice waits for, by the same rule that refuses it
      'igm', b.direction <> 'Import' or not coalesce(p.d -> 'docs' ? 'IGM no.', false), 'can', b.direction <> 'Import' or not coalesce(p.d -> 'docs' ? 'Arrival notice', false),
      'do_no', (select d.do_no from public.kl_delivery_orders d where d.booking_id = b.id and d.voided_at is null limit 1),
      'bls', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'no', l.bl_number, 'type', l.bl_type, 'status', l.status, 'life', l.lifecycle, 'sign', c.x -> 'sign' ->> 'state') order by l.created_at), '[]')
                from public.bls l left join lateral (select x from jsonb_array_elements(k.j -> 'bls') x where x ->> 'bl_id' = l.id::text) c on true where l.booking_id = b.id and l.role = 'House' and l.status <> 'Cancelled'),
      'needs', (select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'part', r.part, 'bl', r.for_bl, 'do', r.for_do and b.direction = 'Import', 'pass_bl', r.pass_bl, 'pass_do', r.pass_do, 'label', r.label) order by r.ord, r.key), '[]')
                  from public._kl_release_rows(b.id) r where not r.ok)) order by b.booking_ref) into v_rows
    from b cross join lateral (select case when exists (select 1 from public.bls l where l.booking_id = b.id and l.role = 'House' and l.status not in ('Cancelled', 'Released')) then public.kl_bl_checks(b.id) end j) k cross join lateral (select case when b.direction = 'Import' then public._kl_docs_missing(b.id) end d) p;
  -- repairs: only the number of the job, the container and what it waits for; for the people who may open M&R, and for Accounts
  if public.can_read_mnr() or public.can('acc.receipts.use') then
    select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'job', e.job_no, 'no', c.container_no, 'stage', e.stage, 'ref', b.booking_ref, 'since', public.kl_local_date(e.created_at)) order by e.created_at), '[]') into v_rep
      from public.mnr_estimates e join public.containers c on c.id = e.container_id left join public.bookings b on b.id = e.returned_on_booking_id
     where e.tenant_id = v_t and (e.stage = 'estimate_received' or e.stage = 'to_recover' and e.charge_to in ('customer', 'agent')) and not coalesce(b.is_test, false);
  end if;
  -- a proforma paid in full is money without a Tax Invoice; for Accounts. Its number only, no amount
  if public.can('acc.receipts.use') then
    select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'ref', b.booking_ref, 'customer', i.party_name, 'no', coalesce(i.erp_ref, i.invoice_no)) order by i.created_at), '[]') into v_tax
      from public.invoices i join public.bookings b on b.id = i.booking_id
     where i.tenant_id = v_t and i.type = 'AR' and i.made_in_erp and i.doc_kind = 'Proforma' and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and not coalesce(i.is_test, false)
       and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not coalesce(b.is_test, false) and coalesce(i.grand_total, i.total_inr, 0) > 0 and public._invoice_balance(i.id) <= 0;
  end if;
  return jsonb_build_object('today', v_day, 'people', v_people, 'rows', coalesce(v_rows, '[]'::jsonb), 'repairs', v_rep, 'to_tax', v_tax);
end $function$;
revoke all on function public.kl_my_work() from public, anon;
grant execute on function public.kl_my_work() to authenticated, service_role;
comment on function public.kl_my_work() is 'Kinetic, My work today: the facts of every open NVOCC booking (dates, yes and no, what a release waits for). No amounts.';

insert into public._functions_before (migration, signature, body) values (3700, '(done)', 'select 1');
notify pgrst, 'reload schema';
