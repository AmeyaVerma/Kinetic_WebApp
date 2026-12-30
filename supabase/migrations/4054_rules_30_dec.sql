-- 4054 (kr/099, 30 Dec 2026): siddharth's answers to the test fixes, for RKS and Kinetic. Undo: 4054_undo.sql. Run after 4027 to 4042 and 4052, before the website.
-- (a) A credit note is issued only after an Admin's yes, on exactly these figures. An Admin who issues it gives that yes by it. A debit note stays as it is.
-- (b) No LUT number is asked for any more. (c) GST on an invoice line is 18% in total; 5% stays on ocean freight, 0% on SEZ customers and on reimbursed duty.
-- (d) Ocean freight on a note is the booking's sell too. (e) A booking does not close while it is not billed, its purchase invoice is missing or its containers are on the ship.
-- (f) Kinetic NVOCC: the sell of the ocean freight is per container (booking_charges.per_box); amount stays the total of the booking, so every report reads on as before.
do $once$ begin if exists (select 1 from public._functions_before where migration = 4054 and signature = '(done)') then raise exception '4054 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again

create function pg_temp.swap(s text, variadic p text[]) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); e text := d; i int := 1; begin
  while i < cardinality(p) loop
    if (length(e) - length(replace(e, p[i], ''))) / length(p[i]) <> 1 then raise exception '4054: % has changed (part %). Nothing was changed.', s, (i + 1) / 2; end if;
    e := replace(e, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (4054, s, d);
  execute e;
end $f$;

-- (a) the yes counts for the note as it stood when it was asked: a changed note asks again
create function public._credit_note_yes(p_id uuid) returns boolean language sql stable security definer set search_path = '' as $f$
  select exists (select 1 from public.approvals a where a.entity_type = 'invoice_note' and a.entity_id = p_id::text and a.status = 'Approved'
                    and not coalesce((a.payload ->> 'direct')::boolean, false) and a.payload ->> 'print' = public._rks_appr_fingerprint(p_id)) $f$;
revoke all on function public._credit_note_yes(uuid) from public, anon, authenticated;
-- what the screen shows on a note: nothing asked, waiting, yes or no
create function public.credit_note_state(p_id uuid) returns jsonb language sql stable security definer set search_path = '' as $f$
  select coalesce((select case when a.status = 'Approved' and a.payload ->> 'print' is distinct from public._rks_appr_fingerprint(p_id) then jsonb_build_object('status', 'Changed')
                               else jsonb_build_object('status', a.status, 'by', a.decided_by, 'why', a.reject_reason) end
                     from public.approvals a join public.invoices i on i.id = p_id and i.tenant_id = public.auth_tenant_id()
                    where a.entity_type = 'invoice_note' and a.entity_id = p_id::text and a.tenant_id = i.tenant_id and not coalesce((a.payload ->> 'direct')::boolean, false)
                      and (public.is_admin() or public.can('acc.invoice.credit_debit_note.use')) order by a.created_at desc limit 1), '{}'::jsonb) $f$;
revoke all on function public.credit_note_state(uuid) from public, anon;
grant execute on function public.credit_note_state(uuid) to authenticated;

select pg_temp.swap('public.request_note_approval(uuid,text)',
  'v_direct := public.ff_rks_invoice(inv.tenant_id, inv.booking_id);', 'v_direct := inv.doc_kind = ''Debit Note'' and public.ff_rks_invoice(inv.tenant_id, inv.booking_id);',
  '''direct'', v_direct', '''direct'', v_direct, ''print'', public._rks_appr_fingerprint(inv.id)');
select pg_temp.swap('public.guard_note_issue()',
  '(public.auth_role() = ''admin'' or public.ff_rks_invoice(new.tenant_id, new.booking_id) or public._kl_feature(new.tenant_id, ''notes_like_rks''))',
  '(public.auth_role() = ''admin'' or new.doc_kind = ''Credit Note'' and public._credit_note_yes(new.id) or new.doc_kind = ''Debit Note'' and (public.ff_rks_invoice(new.tenant_id, new.booking_id) or public._kl_feature(new.tenant_id, ''notes_like_rks'')))',
  'new.note_approved_by := auth.uid(); new.note_approved_at := now();', 'new.note_approved_by := case when public.auth_role() = ''admin'' or new.doc_kind = ''Debit Note'' then auth.uid() end; new.note_approved_at := now(); -- 4054: by whom a credit note was approved stands in approvals',
  'if new.note_approved_at is null and (new.doc_kind = ''Credit Note''', 'if (new.note_approved_at is null or new.doc_kind = ''Credit Note'' and coalesce(public.auth_role(), ''-'') <> ''admin'' and not public._credit_note_yes(new.id)) and (new.doc_kind = ''Credit Note''');
-- (a) and (b)
select pg_temp.swap('public.create_tax_invoice(uuid)',
  E'  if inv.tax_treatment = ''ZERO_RATED_LUT'' and coalesce(trim(cs.lut_number), '''') = '''' then\n    raise exception ''This is an export. Add the LUT number in Company settings before creating the %.'',\n      case when coalesce(inv.doc_kind, ''Proforma'') = ''Proforma'' then ''Tax Invoice'' else inv.doc_kind end using errcode = ''restrict_violation'';\n  end if;\n', '',
  'if not (public.ff_rks_invoice(inv.tenant_id, inv.booking_id) or public._kl_feature(inv.tenant_id, ''notes_like_rks''))',
  'if inv.doc_kind = ''Credit Note'' then if public.auth_role() is distinct from ''admin'' and not public._credit_note_yes(inv.id) then raise exception ''This credit note needs an Admin''''s approval first. Press Send to an Admin.'' using errcode = ''restrict_violation''; end if; -- 4054
    elsif not (public.ff_rks_invoice(inv.tenant_id, inv.booking_id) or public._kl_feature(inv.tenant_id, ''notes_like_rks''))');

-- (c) the rule in one place; the screen asks the same
create function public._gst_ok(p_name text, p_rate numeric, p_treat text, p_sez boolean) returns boolean language sql immutable set search_path = '' as $f$
  select p_treat = 'ZERO_RATED_LUT' or p_rate = 18 or p_rate = 5 and public._is_ocean_line(p_name)
      or p_rate = 0 and (coalesce(p_sez, false) or coalesce(p_name, '') ~* 'reimburs|customs? duty|\m(HMF|MPF)\M') $f$;
revoke all on function public._gst_ok(text, numeric, text, boolean) from public, anon, authenticated;
select pg_temp.swap('public.save_invoice(jsonb)',
  '    l_ig := 0; l_cg := 0; l_sg := 0; l_g := g;',
  E'    if v_rks and not public._gst_ok(coalesce(nullif(trim(ln ->> ''particulars''), ''''), it.name), g, v_treat, party.gst_treatment in (''business_sez'', ''sez_developer'', ''deemed_export''))\n       and not (agn.id is not null and exists (select 1 from public.invoice_lines a where a.invoice_id = agn.id and a.gst_rate = g)) then -- 4054: a note may carry what its invoice carries\n      raise exception ''Line %: GST is 18%% in total (IGST 18%%, or CGST 9%% and SGST 9%%), not %.'', i, trim(trailing ''.'' from to_char(g, ''FM990.##'')) || ''%'' using errcode = ''restrict_violation'';\n    end if;\n    l_ig := 0; l_cg := 0; l_sg := 0; l_g := g;');

-- (f)
alter table public.booking_charges add column per_box numeric check (per_box is null or per_box >= 0);
comment on column public.booking_charges.per_box is '4054: the sell typed per container (NVOCC ocean freight); amount = per_box x containers, kept right by triggers. Null: amount was typed for the whole booking';
create function public._nv_box_count(p_booking uuid) returns integer language sql stable security definer set search_path = '' as $f$
  select greatest(cardinality(public._nv_box_nos(b.id)), coalesce(nullif(substring(b.container_qty::text from '\d+'), '')::int, 0), 1) from public.bookings b where b.id = p_booking $f$;
create function public.tg_charge_per_box() returns trigger language plpgsql security definer set search_path = '' as $f$
begin
  if tg_op = 'UPDATE' and new.per_box is not distinct from old.per_box and new.amount is distinct from old.amount and coalesce(current_setting('app.per_box', true), '') <> '1' then new.per_box := null; end if; -- an older screen typed a total
  if new.per_box is not null then new.amount := round(new.per_box * public._nv_box_count(new.booking_id), 2); end if;
  return new;
end $f$;
create trigger ab_charge_per_box before insert or update of amount, per_box on public.booking_charges for each row execute function public.tg_charge_per_box();
create function public.tg_boxes_change_sell() returns trigger language plpgsql security definer set search_path = '' as $f$
declare v_b uuid; begin
  v_b := case when tg_table_name = 'bookings' then to_jsonb(new) ->> 'id' when tg_op = 'DELETE' then to_jsonb(old) ->> 'booking_id' else to_jsonb(new) ->> 'booking_id' end::uuid;
  if exists (select 1 from public.booking_charges c where c.booking_id = v_b and c.per_box is not null and c.amount is distinct from round(c.per_box * public._nv_box_count(v_b), 2)) then
    perform set_config('app.per_box', '1', true);
    update public.booking_charges c set amount = 0 where c.booking_id = v_b and c.per_box is not null; -- the trigger above works the amount out
    perform set_config('app.per_box', '', true);
  end if;
  return null;
end $f$;
create trigger zz_boxes_change_sell after update of container_qty on public.bookings for each row execute function public.tg_boxes_change_sell();
create trigger zz_boxes_change_sell after insert or delete or update of booking_id, release_reason on public.booking_containers for each row execute function public.tg_boxes_change_sell();
revoke all on function public._nv_box_count(uuid), public.tg_charge_per_box(), public.tg_boxes_change_sell() from public, anon, authenticated;

select pg_temp.swap('public._freight_sell(uuid,uuid)',
  'select greatest(coalesce(nullif(cardinality(public._nv_box_nos(b.id)), 0), nullif(substring(b.container_qty::text from ''\d+''), '''')::int, 1), 1) into v_n from public.bookings b where b.id = p_booking;', 'v_n := public._nv_box_count(p_booking);',
  'jsonb_agg(case when v_rows = 1 and', 'jsonb_agg(case when c.per_box is not null then jsonb_build_object(''type'', null, ''qty'', v_n, ''upto'', v_rows = 1 and v_n > 1, ''currency'', coalesce(c.currency, ''USD''), ''rate'', c.per_box) when v_rows = 1 and',
  'the amount there is for the whole booking', '4054: typed per container. An older amount is for the whole booking');

-- (d) a note: any part of the containers, at the sell
select pg_temp.swap('public._freight_sell_check(uuid)',
  'i.type <> ''AR'' or i.doc_kind <> ''Proforma''', 'i.type <> ''AR'' or i.doc_kind not in (''Proforma'', ''Credit Note'', ''Debit Note'')',
  'if i.bill_type is distinct from ''freight'' and not exists', 'if (i.bill_type is distinct from ''freight'' or i.doc_kind <> ''Proforma'') and not exists',
  '  -- the same lines, whatever their order;', E'  if i.doc_kind <> ''Proforma'' then\n    if exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and public._is_ocean_line(l.particulars)\n                and not exists (select 1 from jsonb_array_elements(v_s -> ''lines'') x where x ->> ''currency'' = l.currency and (x ->> ''rate'')::numeric = l.rate and l.qty <= (x ->> ''qty'')::numeric)) then\n      raise exception ''The ocean freight on a note is the sell on the booking, for up to all of its containers. It cannot be typed.'' using errcode = ''restrict_violation'';\n    end if;\n    return;\n  end if;\n  -- the same lines, whatever their order;');

-- (e)
create function public._purchase_in(p_ff uuid, p_booking uuid) returns boolean language sql stable security definer set search_path = '' as $f$
  select exists (select 1 from public.sales_purchase_docs d where d.removed_at is null and (d.ff_shipment_id = p_ff or d.booking_id = p_booking))
      or p_booking is not null and exists (select 1 from public.kl_port_invoice_lines l where l.booking_id = p_booking) $f$;
create function public._ff_close_unbilled(p_ff uuid) returns text[] language sql stable security definer set search_path = '' as $f$
  select array_remove(array[
    case when 'freight' = any (m.k) then 'the freight invoice was never made' end,
    case when 'local' = any (m.k) then 'the local invoice was never made' end,
    case when not public._purchase_in(s.id, null) then 'the purchase invoice is not on the booking' end,
    case when s.booking_type = 'Export' and (public._ff_tick_date(s.id, 'exp_sailed') is not null or coalesce(s.pol_etd, s.etd)::date < (now() at time zone 'Asia/Kolkata')::date)
          and public._ff_tick_date(s.id, 'exp_arrived_fpod') is null and s.dsr_actual_arrival is null and coalesce(coalesce(s.fpod_eta, s.pod_eta, s.eta)::date, 'infinity'::date) > (now() at time zone 'Asia/Kolkata')::date
         then 'the containers are still on the ship' || coalesce(' (arrival ' || to_char(coalesce(s.fpod_eta, s.pod_eta, s.eta)::date, 'DD/MM/YYYY') || ')', ', no arrival date is entered') end], null)
    from public.ff_shipments s cross join lateral (select public._rks_sales_missing(s.id) k) m where s.id = p_ff $f$;
revoke all on function public._purchase_in(uuid, uuid), public._ff_close_unbilled(uuid) from public, anon, authenticated;
select pg_temp.swap('public._rks_close_notes(uuid)',
  E'    case when ''freight'' = any (m.k) then ''the freight invoice was never made'' end,\n    case when ''local'' = any (m.k) then ''the local invoice was never made'' end,\n', '');
select pg_temp.swap('public.rks_close_blockers(uuid)', E'  return v;\nend $function$', E'  return v || public._ff_close_unbilled(p_ff); -- 4054\nend $function$');
select pg_temp.swap('public._kl_close_state(uuid)',
  'then waits := waits || ''no invoice was made on it''::text; end if;', E'then blockers := blockers || ''no invoice was made on it''::text; end if;\n  if not public._purchase_in(null, p_booking) then blockers := blockers || ''the purchase invoice is not on the booking''::text; end if; -- 4054');

insert into public._functions_before (migration, signature, body) values (4054, '(done)', 'select 1');
notify pgrst, 'reload schema';
