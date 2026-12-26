-- 3802 (docs/RKS_PORTAL_RULES.md, Siddharth 26 Dec 2026): what an RKS customer sees and does. After 3800 and 3801. Kinetic is not changed.
insert into public._functions_before (migration, signature, body)
select 3472, p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('rks_portal_shipments', 'rks_portal_shipment', 'rks_portal_document_file', 'rks_portal_detention', 'rks_portal_statement',
   'rks_portal_decide_hbl_draft', 'rks_portal_hbl_drafts', 'tg_ff_doc_portal_guard', 'tg_portal_ff_events', 'rks_portal_invoices', 'portal_invoice_file', 'portal_new_thread', 'notify_invoice_events', 'rks_payment_report_reject', 'account_statement') on conflict do nothing;

-- Rule 9: the list starts on the day the first real customer login is made; older shipments show while open. Any own booking still opens by its number.
alter table public.tenants add column if not exists portal_since date;
comment on column public.tenants.portal_since is 'The day the customer portal started here (first real customer login). Older closed shipments open by booking number only.';
create or replace function public.tg_portal_since() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.kind = 'customer' and not coalesce(new.is_test, false) then
    update public.tenants set portal_since = (new.created_at at time zone 'Asia/Kolkata')::date where id = new.tenant_id and portal_since is null;
  elsif tg_op = 'UPDATE' and new.kind = 'customer' and new.is_test and not coalesce(old.is_test, false) then -- a login marked as a test later does not count: take the first real one, or none yet
    update public.tenants t set portal_since = (select min((a.created_at at time zone 'Asia/Kolkata')::date) from public.portal_accounts a where a.tenant_id = t.id and a.kind = 'customer' and not coalesce(a.is_test, false))
     where t.id = new.tenant_id and t.portal_since = (new.created_at at time zone 'Asia/Kolkata')::date;
  end if;
  return null;
end $$;
drop trigger if exists portal_since on public.portal_accounts;
create trigger portal_since after insert or update of is_test on public.portal_accounts for each row execute function public.tg_portal_since();

-- Rule 12: staff already pick the hold reason from a fixed list; this is how the customer reads it. Anything typed by hand stays internal (null).
create or replace function public._portal_hold_line(p_reason text) returns text language sql immutable set search_path to 'public' as $$
  select case split_part(split_part(coalesce(p_reason, ''), ':', 1), ' (', 1)
    when 'Customer asked' then 'On hold as you asked' when 'Documents missing' then 'Documents are missing' when 'Payment pending' then 'Payment is pending'
    when 'Line or vessel issue' then 'Shipping line or vessel issue' when 'Customs issue' then 'Customs issue' when 'Cancelled by customer' then 'Cancelled at your request' end $$;

-- Rule 16: a correction can be asked until the HBL itself is there.
create or replace function public._portal_hbl_issued(p_ff uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.ff_shipments f where f.id = p_ff and coalesce(f.house_doc_version, 0) > 0)
      or exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'HBL' and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') $$;

create or replace function public._portal_do_sent(p_ff uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'DO' and d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') $$;

-- Rule 19: the Tax Invoice needs its own "Send to customer". Until then the customer keeps seeing the proforma they paid, without its PDF.
create table if not exists public.portal_proforma_kept (invoice_id uuid primary key, tenant_id uuid not null, proforma_no text, kept_at timestamptz not null default now());
alter table public.portal_proforma_kept enable row level security;
revoke all on public.portal_proforma_kept from public, anon, authenticated;
comment on table public.portal_proforma_kept is 'Proformas a customer already had when their Tax Invoice was made. Read only by the portal functions; the row goes once the Tax Invoice is sent.';
create or replace function public.tg_portal_tax_needs_send() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.type is distinct from 'AR' or not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if old.doc_kind = 'Proforma' and new.doc_kind = 'Tax Invoice' and coalesce(old.published_to_portal, false) then
    new.published_to_portal := false;
    insert into public.portal_proforma_kept (invoice_id, tenant_id, proforma_no) values (new.id, new.tenant_id, coalesce(new.proforma_no, old.invoice_no)) on conflict (invoice_id) do nothing;
  elsif new.published_to_portal and not coalesce(old.published_to_portal, false) then
    delete from public.portal_proforma_kept where invoice_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists zzz_portal_tax_needs_send on public.invoices;
create trigger zzz_portal_tax_needs_send before update of doc_kind, published_to_portal on public.invoices for each row execute function public.tg_portal_tax_needs_send();
create or replace function public._portal_proforma_kept(p_inv uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.portal_proforma_kept k where k.invoice_id = p_inv) $$;

-- Rule 18: why a DO cannot go to the customer yet, null when it can. An Admin's early release is the "DO released to CHA" tick with its reason (ff_do_payment_guard).
create or replace function public._portal_do_wait(p_ff uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select case when not exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps l on l.id = t.step_id
                 where t.ff_shipment_id = p_ff and l.code = 'imp_do_release_cha' and t.unticked_at is null and not coalesce(t.skipped, false) and t.note ilike 'Released without full payment:%')
    then nullif(concat_ws(' ', nullif(public._rks_do_block_reason(p_ff), ''),
      (select 'Payment is still pending on debit note ' || string_agg(i.invoice_no, ', ' order by i.invoice_no) || '.' from public.invoices i
        where i.ff_shipment_id = p_ff and i.type = 'AR' and i.doc_kind = 'Debit Note' and i.deleted_at is null and i.paid_at is null and coalesce(i.status, '') not in ('Draft', 'Cancelled', 'Void') and public._invoice_balance(i.id) > 0.005)), '') end $$;

-- Rule 17: the customer hears about an HBL, arrival notice or DO when staff send it, not before.
create or replace function public.tg_portal_doc_sent() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare s record; v text;
begin
  if not new.visible_to_portal or (tg_op = 'UPDATE' and old.visible_to_portal) or new.slot not in ('HBL', 'CAN', 'DO') or new.deleted_at is not null or not public.is_rks_tenant(new.tenant_id) then return null; end if;
  select f.ref, f.is_test, coalesce(f.booking_party_id, public.try_uuid(f.customer_id::text)) party into s from public.ff_shipments f where f.id = new.ff_shipment_id;
  if s.party is null or coalesce(s.is_test, false) then return null; end if;
  v := case new.slot when 'HBL' then 'HBL' when 'CAN' then 'Arrival notice' else 'Delivery order' end;
  perform public.portal_notify_party(new.tenant_id, s.party, 'customer', case new.slot when 'HBL' then 'hbl_issued' when 'CAN' then 'arrival_notice' else 'do_ready' end,
    v || ' for ' || coalesce(s.ref, 'your shipment'), 'The ' || case new.slot when 'HBL' then 'HBL' else lower(v) end || ' for ' || coalesce(s.ref, 'your shipment') || ' is on your portal.', '/documents');
  return null;
end $$;
drop trigger if exists zz_portal_doc_sent on public.ff_doc_files;
create trigger zz_portal_doc_sent after insert or update of visible_to_portal on public.ff_doc_files for each row execute function public.tg_portal_doc_sent();

drop function if exists public.rks_portal_hbl_drafts();
create function public.rks_portal_hbl_drafts()
returns table(id uuid, booking_ref text, pol text, pod text, version integer, file_name text, sent_at timestamptz, status text, decided_at timestamptz, decided_by_name text,
              correction text, can_open boolean, can_answer boolean, can_correct boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_role text; v_any boolean := public.is_rks_tenant(public.auth_tenant_id()); -- rule 15: any login of an RKS customer
begin
  if coalesce(public.portal_kind(), '') <> 'customer' then return; end if;
  select pa.portal_role into v_role from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id();
  v_any := v_any or coalesce(v_role, 'Admin') in ('Admin', 'Operations', 'Booker');
  return query
  select r.id, f.ref, f.port_of_loading, f.destination, r.version, d.file_name, r.sent_at, r.status, r.decided_at, r.decided_by_name, r.correction,
         o.ok, r.status = 'Waiting' and v_any,
         r.status = 'Approved' and v_any and o.ok and public.is_rks_tenant(r.tenant_id) and not public._portal_hbl_issued(r.ff_shipment_id)
    from public.ff_hbl_draft_reviews r
    join public.ff_shipments f on f.id = r.ff_shipment_id
    join public.ff_doc_files d on d.id = r.doc_file_id
   cross join lateral (select d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded' ok) o
   where r.tenant_id = public.auth_tenant_id() and r.status <> 'Withdrawn' and public.rks_portal_owns_ff(r.ff_shipment_id)
   order by r.sent_at desc;
end $$;
revoke all on function public.rks_portal_hbl_drafts() from public, anon;
grant execute on function public.rks_portal_hbl_drafts() to authenticated;

create or replace function public.rks_portal_document_file(p_file uuid) returns table(tenant_id uuid, storage_path text, file_name text)
language sql stable security definer set search_path to 'public' as $$
  -- 3802: also for an older closed shipment opened by its number
  select d.tenant_id, d.storage_path, d.file_name from public.ff_doc_files d join public.ff_shipments s on s.id = d.ff_shipment_id
   where d.id = p_file and public.rks_portal_party() is not null and d.tenant_id = public.auth_tenant_id() and public.rks_portal_owns_ff(d.ff_shipment_id) and not s.is_consol_parent
     and (not coalesce(s.is_test, false) or public.rks_portal_is_test_login())
     and d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded' and public._rks_portal_slot_mine(d.slot) $$;

-- Changes inside existing functions; each stops the whole update if its line is not there exactly once.
do $x$
declare c record; d text; n int; chk text := current_setting('check_function_bodies');
begin
  perform set_config('check_function_bodies', 'off', true); -- some functions change in several steps and are only whole after the last one
  for c in select * from (values
    ('rks_portal_shipments', $a$     and not f.is_consol_parent$a$, $b$     and not f.is_consol_parent
     and (not public.is_rks_tenant(f.tenant_id) or (coalesce(f.hold_reason, '') not like 'Number free to reuse%' -- 3802
          and (not (coalesce(f.lc_closed, false) or f.closed_at is not null) or (f.created_at at time zone 'Asia/Kolkata')::date >= (select t.portal_since from public.tenants t where t.id = f.tenant_id))))$b$),
    ('rks_portal_shipment', $a$'on_hold', f.on_hold,$a$, $b$'on_hold', f.on_hold, 'hold_line', case when f.on_hold and public.is_rks_tenant(f.tenant_id) then public._portal_hold_line(f.hold_reason) end, -- 3802
   $b$),
    ('rks_portal_shipment', $a$'lc_closed', f.lc_closed,$a$, $b$'lc_closed', coalesce(f.lc_closed, false) or (public.is_rks_tenant(f.tenant_id) and f.closed_at is not null),$b$),
    ('rks_portal_shipment', $a$'do_issued', f.do_issued,$a$, $b$'do_issued', case when public.is_rks_tenant(f.tenant_id) then public._portal_do_sent(f.id) else f.do_issued end,$b$),
    -- a payment confirmed, or not found, on a proforma whose Tax Invoice is not sent yet
    ('notify_invoice_events', $a$old.paid_at is null and new.published_to_portal then$a$, $b$old.paid_at is null and (new.published_to_portal or public._portal_proforma_kept(new.id)) then -- 3802$b$),
    ('notify_invoice_events', $a$'Payment received for invoice ' || coalesce(new.zoho_invoice_id, new.invoice_no)$a$, $b$'Payment received for invoice ' || case when new.published_to_portal then coalesce(new.zoho_invoice_id, new.invoice_no) else coalesce(new.proforma_no, new.invoice_no) end$b$),
    ('notify_invoice_events', $a$your payment for invoice ' || coalesce(new.zoho_invoice_id, new.invoice_no)$a$, $b$your payment for invoice ' || case when new.published_to_portal then coalesce(new.zoho_invoice_id, new.invoice_no) else coalesce(new.proforma_no, new.invoice_no) end$b$),
    ('rks_payment_report_reject', $a$i.party_id is not null and i.published_to_portal then$a$, $b$i.party_id is not null and (i.published_to_portal or public._portal_proforma_kept(i.id)) then$b$),
    ('rks_payment_report_reject', $a$payment for ' || coalesce(i.zoho_invoice_number, i.invoice_no)$a$, $b$payment for ' || case when i.published_to_portal then coalesce(i.zoho_invoice_number, i.invoice_no) else coalesce(i.proforma_no, i.invoice_no) end$b$),
    -- rule 21, the older statement call too
    ('account_statement', $a$if p_party is distinct from public.portal_party_id() then return; end if;$a$, $b$if p_party is distinct from public.portal_party_id() or public.is_rks_tenant(public.auth_tenant_id()) then return; end if; -- 3802$b$),
    -- rule 10: free days yes, the detention amount no
    ('rks_portal_detention', $a$case when public.portal_role_can('accounts') then d.expected end$a$, $b$case when public.portal_role_can('accounts') and not public.is_rks_tenant(s.tenant_id) then d.expected end$b$),
    -- rule 21: the statement is asked for, not downloaded
    ('rks_portal_statement', $a$  if v_party is null or not public.portal_role_can('accounts') then return null; end if;$a$, $b$  if v_party is null or not public.portal_role_can('accounts') or public.is_rks_tenant(v_t) then return null; end if; -- 3802$b$),
    ('rks_portal_decide_hbl_draft', $a$  if coalesce(v_role, 'Admin') not in ('Admin', 'Operations', 'Booker') then$a$, $b$  if coalesce(v_role, 'Admin') not in ('Admin', 'Operations', 'Booker') and not public.is_rks_tenant(public.auth_tenant_id()) then$b$),
    ('rks_portal_decide_hbl_draft', $a$  if r.status <> 'Waiting' then$a$, $b$  if r.status = 'Approved' and not p_approve and public.is_rks_tenant(r.tenant_id) then -- 3802: a correction after approving
    if public._portal_hbl_issued(r.ff_shipment_id) then raise exception 'The HBL is already issued. Send us a message instead.' using errcode = 'restrict_violation'; end if;
  elsif r.status <> 'Waiting' then$b$),
    ('rks_portal_decide_hbl_draft', $a$correction = case when p_approve then null else v_note end$a$, $b$correction = case when p_approve then null else v_note end, decided_via = 'Portal', recorded_by_name = null$b$),
    -- rule 18: a DO goes to the customer once released: everything paid, or an Admin released it with a reason
    ('tg_ff_doc_portal_guard', $a$  return new;$a$, $b$  if new.visible_to_portal and new.slot = 'DO' and (tg_op = 'INSERT' or not coalesce(old.visible_to_portal, false)) and public.is_rks_tenant(new.tenant_id)
     and public._portal_do_wait(new.ff_shipment_id) is not null then -- 3802
    raise exception '% The DO goes to the customer after payment, or once an Admin releases it with a reason.', public._portal_do_wait(new.ff_shipment_id) using errcode = 'restrict_violation';
  end if;
  return new;$b$),
    ('tg_portal_ff_events', $a$  if coalesce(new.house_doc_version, 0) > coalesce(old.house_doc_version, 0) and$a$, $b$  if not public.is_rks_tenant(new.tenant_id) and coalesce(new.house_doc_version, 0) > coalesce(old.house_doc_version, 0) and$b$),
    ('tg_portal_ff_events', $a$  if coalesce(new.arrival_notice_sent, false) and$a$, $b$  if not public.is_rks_tenant(new.tenant_id) and coalesce(new.arrival_notice_sent, false) and$b$),
    ('tg_portal_ff_events', $a$  if coalesce(new.do_issued, false) and$a$, $b$  if not public.is_rks_tenant(new.tenant_id) and coalesce(new.do_issued, false) and$b$),
    ('rks_portal_invoices', $a$  select i.id, coalesce(i.zoho_invoice_number, i.invoice_no), i.doc_kind, s.ref,$a$, $b$  select i.id, case when k.kept then coalesce(i.proforma_no, i.invoice_no) else coalesce(i.zoho_invoice_number, i.invoice_no) end, case when k.kept then 'Proforma' else i.doc_kind end, s.ref, -- 3802
        $b$),
    ('rks_portal_invoices', $a$public._portal_pdf_current(i.id, i.pdf_path) is not null$a$, $b$not k.kept and public._portal_pdf_current(i.id, i.pdf_path) is not null$b$),
    ('rks_portal_invoices', $a$    left join public.ff_shipments s on s.id = i.ff_shipment_id$a$, $b$    left join public.ff_shipments s on s.id = i.ff_shipment_id
   cross join lateral (select not i.published_to_portal and public._portal_proforma_kept(i.id) kept) k$b$),
    ('rks_portal_invoices', $a$     and i.published_to_portal$a$, $b$     and (i.published_to_portal or k.kept)$b$),
    ('portal_invoice_file', $a$public._portal_pdf_current(i.id, i.pdf_path), i.receipt_path$a$, $b$case when i.published_to_portal then public._portal_pdf_current(i.id, i.pdf_path) end, i.receipt_path$b$),
    ('portal_new_thread', $a$      select x.id into v_ship from public.rks_portal_shipments() x where x.ref = btrim(p_ref);$a$, $b$      v_ship := public.try_uuid(public.rks_portal_shipment(btrim(p_ref)) ->> 'id'); -- 3802: older closed ones too$b$)
  ) v(fn, a, b) loop
    select count(*), max(pg_get_functiondef(p.oid)) into n, d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = c.fn;
    if n <> 1 or length(d) - length(replace(d, c.a, '')) <> length(c.a) then raise exception '3802: % is not as expected (%)', c.fn, left(c.a, 60); end if;
    execute replace(d, c.a, c.b);
  end loop;
  perform set_config('check_function_bodies', 'on', true);
  execute pg_get_functiondef('public.rks_portal_invoices()'::regprocedure); -- the finished one must be valid
  perform set_config('check_function_bodies', chk, true);
end $x$;

-- The list also gives the hold reason in our words, and "DO ready" only once the DO was sent. One more column, so the function is made again.
do $x$
declare d text; v text; c record;
begin
  select pg_get_functiondef('public.rks_portal_shipments()'::regprocedure) into d; v := d;
  for c in select * from (values ('hbl_draft_waiting boolean)', 'hbl_draft_waiting boolean, hold_line text)'),
    ('f.lc_closed, f.on_hold, f.do_issued,', 'coalesce(f.lc_closed, false) or (public.is_rks_tenant(f.tenant_id) and f.closed_at is not null), f.on_hold, case when public.is_rks_tenant(f.tenant_id) then public._portal_do_sent(f.id) else f.do_issued end,'),
    ('r.ff_shipment_id = f.id and r.status = ''Waiting'')', 'r.ff_shipment_id = f.id and r.status = ''Waiting''),
         case when f.on_hold and public.is_rks_tenant(f.tenant_id) then public._portal_hold_line(f.hold_reason) end')) x(a, b) loop
    if length(v) - length(replace(v, c.a, '')) <> length(c.a) then raise exception '3802: rks_portal_shipments is not as expected (%)', c.a; end if;
    v := replace(v, c.a, c.b);
  end loop;
  drop function public.rks_portal_shipments(); execute v;
end $x$;
revoke all on function public.rks_portal_shipments() from public, anon;
grant execute on function public.rks_portal_shipments() to authenticated, service_role;
revoke all on function public._portal_hold_line(text), public._portal_hbl_issued(uuid), public._portal_proforma_kept(uuid), public._portal_do_wait(uuid), public._portal_do_sent(uuid), public.tg_portal_since(), public.tg_portal_tax_needs_send(), public.tg_portal_doc_sent() from public, anon, authenticated;
notify pgrst, 'reload schema';
