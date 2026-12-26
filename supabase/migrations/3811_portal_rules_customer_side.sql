-- A second run stops here and changes nothing; 3811_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3811 and signature = '(done)') then raise exception '3811 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3811 (docs/RKS_PORTAL_RULES.md, docs/KINETIC_PORTAL_RULES.md, 26 Dec 2026): what a Kinetic customer sees and does, by the RKS rules, freight and NVOCC in one list. After 3810.
-- The "is this RKS" tests of 3800 to 3804 now ask _portal_rules_on(). RKS: the same answers. Kinetic: as before until 3830. NVOCC bookings come from the _kl_portal_* helpers.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

-- ---------- 1. the switch in place of the company, nothing else
do $x$
declare c record;
begin
  for c in select * from (values
    ('public.rks_hbl_draft_mail_tick(uuid,boolean)', 1), ('public.approve_ff_doc_file(uuid,boolean)', 1), ('public.tg_portal_tax_needs_send()', 1), ('public.tg_portal_doc_sent()', 1), ('public.rks_portal_hbl_drafts()', 3),
    ('public.rks_portal_shipment(text)', 6), ('public.rks_portal_detention()', 1), ('public._portal_no_statement(uuid)', 1), ('public.rks_portal_decide_hbl_draft(uuid,boolean,text)', 3),
    ('public.tg_ff_doc_portal_guard()', 2), ('public.tg_portal_party_changed()', 1), ('public.portal_send_reminders(date)', 1), ('public.tg_portal_ff_events()', 3), ('public.rks_portal_sheet()', 1), ('public._portal_pdf_path(uuid)', 1), ('public._portal_paper_ok(uuid,uuid,text)', 1), ('public.notify_invoice_events()', 1)) v(fn, n) loop
    perform pg_temp.swap(3811, c.fn, 'public.is_rks_tenant(', 'public._portal_rules_on(', c.n);
  end loop;
end $x$;
select pg_temp.swap(3811, 'public.rks_send_hbl_draft_to_portal(uuid)', $a$if public.is_rks_tenant(v_t) and coalesce($a$, $b$if public._portal_rules_on(v_t) and coalesce($b$);

-- ---------- 2. freight and NVOCC together
-- the list: two more columns, so the function is made again
do $x$
declare d text; v text; c record;
begin
  d := pg_get_functiondef('public.rks_portal_shipments()'::regprocedure); v := d;
  insert into public._functions_before (migration, signature, body) values (3811, 'public.rks_portal_shipments()', d);
  for c in select * from (values
    ('hbl_draft_waiting boolean, hold_line text)', 'hbl_draft_waiting boolean, hold_line text, kind text, status_text text)', 1),
    ('public.is_rks_tenant(', 'public._portal_rules_on(', 6),
    ('public._portal_hold_line(f.hold_reason) end', 'public._portal_hold_line(f.hold_reason) end, ''ff''::text, null::text /* 3811 */', 1),
    ('   order by f.created_at desc', '   union all select * from public._kl_portal_rows()
   order by 20 desc', 1)) x(a, b, n) loop
    if (length(v) - length(replace(v, c.a, ''))) / length(c.a) <> c.n then raise exception '3811: rks_portal_shipments is not as expected (%)', c.a; end if;
    v := replace(v, c.a, c.b);
  end loop;
  drop function public.rks_portal_shipments(); execute v;
end $x$;
revoke all on function public.rks_portal_shipments() from public, anon;
grant execute on function public.rks_portal_shipments() to authenticated, service_role;

select pg_temp.swap(3811, 'public.rks_portal_shipment(text)', $a$  if not found then return null; end if;$a$, $b$  if not found then return public._kl_portal_booking(p_ref); end if; /* 3811 */$b$);
select pg_temp.swap(3811, 'public.rks_portal_shipment(text)', $a$public._rks_portal_slot_mine(d.slot)), '[]'::jsonb)
  );$a$, $b$public._rks_portal_slot_mine(d.slot)), '[]'::jsonb)
  ) || case when public.is_rks_tenant(f.tenant_id) or not public._portal_rules_on(f.tenant_id) then '{}'::jsonb
            else jsonb_build_object('kind', 'ff', 'status_text', null) || coalesce(public._kl_do_ask_state(null, f.id), '{}'::jsonb) end; /* 3811 */$b$);

select pg_temp.swap(3811, 'public.rks_portal_documents()', $a$   order by d.uploaded_at desc$a$, $b$   union all select * from public._kl_portal_docs() -- 3811
   order by 6 desc$b$);
select pg_temp.swap(3811, 'public.rks_portal_document_file(uuid)', $a$public._rks_portal_slot_mine(d.slot)$a$, $b$public._rks_portal_slot_mine(d.slot)
  union all select * from public._kl_portal_doc_file(p_file) -- 3811
$b$);
select pg_temp.swap(3811, 'public.rks_portal_hbl_draft_file(uuid)', $a$     and public.rks_portal_owns_ff(r.ff_shipment_id);$a$, $b$     and public.rks_portal_owns_ff(r.ff_shipment_id);
  if not found then return query select * from public._kl_portal_doc_file(p_review); end if; /* 3811 */$b$);
select pg_temp.swap(3811, 'public.rks_portal_hbl_drafts()', $a$   order by r.sent_at desc;$a$, $b$   union all select * from public._kl_portal_drafts() -- 3811
   order by 7 desc;$b$);
select pg_temp.swap(3811, 'public.rks_portal_decide_hbl_draft(uuid,boolean,text)', $a$raise exception 'Only the customer can answer an HBL draft.' using errcode = 'insufficient_privilege'; end if;$a$,
  $b$raise exception 'Only the customer can answer an HBL draft.' using errcode = 'insufficient_privilege'; end if;
  if public._kl_portal_decide_draft(p_review, p_approve, p_correction) then return; end if; /* 3811: an NVOCC BL draft */$b$);
-- free days only: at Kinetic not even the currency of a detention rate
select pg_temp.swap(3811, 'public.rks_portal_detention()', $a$then d.expected end, d.currency,$a$, $b$then d.expected end, case when public.is_rks_tenant(s.tenant_id) or not public._portal_rules_on(s.tenant_id) then d.currency end, -- 3811
        $b$);
select pg_temp.swap(3811, 'public.rks_portal_detention()', $a$   order by d.risk_rank, d.free_ends_on nulls last, d.ref, d.container_no$a$, $b$   union all select * from public._kl_portal_boxes()
   order by 14, 7 nulls last, 1, 2$b$);
select pg_temp.swap(3811, 'public.rks_portal_sheet()', $a$nulls last, m.ref), '[]')$a$, $b$nulls last, m.ref), '[]') || coalesce(public._kl_portal_sheet(), '[]') /* 3811 */$b$);

-- ---------- 3. invoices: NVOCC ones say their booking, have a PDF and reach Finance with a link
select pg_temp.swap(3811, 'public.rks_portal_invoices()', $a$else i.doc_kind end, s.ref, -- 3802$a$, $b$else i.doc_kind end,
         coalesce(s.ref, case when not public.is_rks_tenant(i.tenant_id) and public._portal_rules_on(i.tenant_id) then (select b.booking_ref from public.bookings b where b.id = i.booking_id and b.tenant_id = i.tenant_id) end), /* 3802, 3811 */$b$);
select pg_temp.swap(3811, 'public._portal_pdf_path(uuid)', $a$select i.ff_shipment_id || '/portal-invoices/'$a$, $b$select coalesce(i.ff_shipment_id, i.booking_id) || '/portal-invoices/'$b$);
select pg_temp.swap(3811, 'public._portal_pdf_path(uuid)', $a$i.ff_shipment_id is not null$a$, $b$(i.ff_shipment_id is not null or (i.booking_id is not null and not public.is_rks_tenant(i.tenant_id)))$b$);
select pg_temp.swap(3811, 'public.rks_portal_report_payments(jsonb,date,text,text)', $a$and x.ff_shipment_id is not null order by x.invoice_no limit 1;$a$, $b$and x.ff_shipment_id is not null order by x.invoice_no limit 1;
  if v_link is null then -- 3811: an NVOCC invoice
    select '/nvocc/' || b.booking_ref || '?tab=invoicing' into v_link from public.invoices x join public.bookings b on b.id = x.booking_id where x.id = any (v_ids) order by x.invoice_no limit 1;
  end if;$b$);

-- the customer's copy of an NVOCC invoice lies with the papers of the booking, which everybody with NVOCC may open: only who sees the amounts opens it (as the invoice row itself, "kl nvocc invoice amounts")
drop policy if exists "portal invoice pdf read" on storage.objects;
create policy "portal invoice pdf read" on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'booking-documents' or (storage.foldername(name))[2] is distinct from 'portal-invoices' or (select public.can_read_invoices()) or (select public.kl_sees_amounts()));

-- ---------- 4. the rest
-- the portal of Kinetic says BL, that of RKS says HBL: the notices and messages too
create or replace function public._portal_bl_word(p_tenant uuid) returns text language sql stable security definer set search_path to 'public' as $$ select case when public._portal_rules_on(p_tenant) and not public.is_rks_tenant(p_tenant) then 'BL' else 'HBL' end $$;
revoke all on function public._portal_bl_word(uuid) from public, anon, authenticated;
select pg_temp.swap(3811, 'public.tg_portal_hbl_draft_sent()', $a$'HBL draft ready for '$a$, $b$public._portal_bl_word(new.tenant_id) || ' draft ready for '$b$);
select pg_temp.swap(3811, 'public.tg_portal_doc_sent()', $a$when 'HBL' then 'HBL'$a$, $b$when 'HBL' then public._portal_bl_word(new.tenant_id)$b$, 2);
select pg_temp.swap(3811, 'public.rks_portal_decide_hbl_draft(uuid,boolean,text)', $a$raise exception 'The HBL is already issued. Send us a message instead.' using$a$, $b$raise exception 'The % is already issued. Send us a message instead.', public._portal_bl_word(r.tenant_id) using$b$);
select pg_temp.swap(3811, 'public.rks_portal_decide_hbl_draft(uuid,boolean,text)', $a$raise exception 'Only the customer can answer an HBL draft.' using$a$, $b$raise exception 'Only the customer can answer the % draft.', public._portal_bl_word(public.auth_tenant_id()) using$b$);
select pg_temp.swap(3811, 'public.tg_portal_activity()', $a$'Approved HBL draft' else 'Asked for an HBL correction' end$a$, $b$'Approved ' || public._portal_bl_word(new.tenant_id) || ' draft' else 'Asked for ' || case public._portal_bl_word(new.tenant_id) when 'BL' then 'a BL' else 'an HBL' end || ' correction' end$b$);
select pg_temp.swap(3811, 'public.rks_portal_home()', $a$    'active', (select$a$, $b$    'portal_rules', public._portal_rules_on(public.auth_tenant_id()), -- 3811
    'active', (select$b$);
-- a message about an NVOCC booking goes on the booking, never in the freight column
select pg_temp.swap(3811, 'public.portal_new_thread(text,text,text,jsonb,uuid)', $a$      v_ship := public.try_uuid(public.rks_portal_shipment(btrim(p_ref)) ->> 'id'); /* 3802: older closed ones too */$a$,
  $b$      select case when coalesce(x.j ->> 'kind', 'ff') = 'ff' then public.try_uuid(x.j ->> 'id') end into v_ship from (select public.rks_portal_shipment(btrim(p_ref)) j) x; /* 3802: older closed ones too; 3811 */$b$);
-- Kinetic: the portal notice (tg_portal_hbl_draft_sent) already carries Kinetic's own mail, name and address, and waits when no sender is set. The mail below is written in the name of RKS.
select pg_temp.swap(3811, 'public.rks_send_hbl_draft_to_portal(uuid)', $a$  for u in select distinct pa.user_id, nullif(trim(p.email), '') as email$a$, $b$  if public._portal_rules_on(v_t) and not public.is_rks_tenant(v_t) then return v_id; end if; -- 3811
  for u in select distinct pa.user_id, nullif(trim(p.email), '') as email$b$);
-- Kinetic: a customer hears of a decision from the portal's own notice, never with a link to our Approvals page
select pg_temp.swap(3811, 'public.tg_notify_approval()', $a$  elsif tg_op = 'UPDATE' and old.status = 'Pending'$a$, $b$  elsif tg_op = 'UPDATE' and public._portal_rules_on(new.tenant_id) and not public.is_rks_tenant(new.tenant_id)
        and exists (select 1 from public.portal_accounts a where a.user_id = new.requested_by_user and a.tenant_id = new.tenant_id and a.kind = 'customer') then -- 3811
    if new.entity_type = 'portal_account' and old.status = 'Pending' and new.status in ('Approved', 'Rejected') then -- the one request the portal notice does not cover
      perform public.notify_user(new.tenant_id, new.requested_by_user, 'request_decided', 'Your request was ' || lower(new.status),
        coalesce(new.summary, 'Portal login') || case when new.status = 'Rejected' and new.reject_reason is not null then ' · ' || new.reject_reason else '' end, '/profile');
    end if;
  elsif tg_op = 'UPDATE' and old.status = 'Pending'$b$);

insert into public._functions_before (migration, signature, body) values (3811, '(done)', 'select 1');
notify pgrst, 'reload schema';
