-- 4014 · Only our own TDS declaration, filled in, signed and stamped, is taken (Siddharth, 28 Dec: "we want the tds letter only", then "tds declaration is taken in a format
--   ... signed and stamped and filled in ... not even a user should be able to get away with uploading just anything"). RKS and Kinetic, staff and customers; Fedrex as before.
-- tds_format gives the website what it prints on the format (our name and address, the customer, the invoice). The website reads the file that comes back (OCR of the page as
--   it looks) and measures the ink on the letterhead's place and on the signature's place. tds_letter_check then says yes only when it is our format, to us, by this customer, for
--   one of the invoices, every field filled, on a letterhead, signed and stamped; or when it is the TDS certificate itself (Form 16A, or its new number 131).
-- Each answer is kept with who asked. The three places a letter can stand (freight file, NVOCC document, invoice) and the customer portal take a file only when it passed, so no
--   other door goes round it. An Admin can let one file through with a reason. The declaration itself stays optional and holds nothing back. Papers already there are not touched.
-- Undo: 4014_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4014 and signature = '(done)') then raise exception '4014 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> 1 then raise exception '% is not as expected (% times) near: %', p_fn, n, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (4014, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

create table if not exists public.tds_letter_checks (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), path text not null, file_name text,
  ff_shipment_id uuid, booking_id uuid, invoice_id uuid, how text not null check (how in ('text', 'ocr')), ok boolean not null, kind text not null, why text,
  admin_reason text, words text, page jsonb, checked_by uuid not null, checked_by_name text, checked_at timestamptz not null default now());
comment on table public.tds_letter_checks is '4014: every file offered as a TDS letter, the answer, and who offered it. words = the start of what was read; page = the ink measured on it.';
create index if not exists tds_letter_checks_path on public.tds_letter_checks (tenant_id, path) where ok;
alter table public.tds_letter_checks enable row level security;
revoke all on public.tds_letter_checks from public, anon, authenticated; -- only through the functions below
grant select on public.tds_letter_checks to authenticated;
create policy "tds letter checks read" on public.tds_letter_checks for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));

-- ---------- what the page says. p_marks: names (the customer's names and PAN), nums (invoice numbers), us (our name), each in capitals and digits only.
-- p_page: head and sign = squares of ink above the letter and at the signature, stamp = the same when it is more ink than a signature alone
create or replace function public._tds_fold(p text) returns text language sql immutable set search_path to 'public' as $f$
  select translate(regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9]+', '', 'g'), 'OQDILSBZG', '000115826') $f$; -- the letters a scan mixes up with digits
create or replace function public._tds_letter_verdict(p_text text, p_marks jsonb, p_page jsonb) returns jsonb language plpgsql immutable set search_path to 'public' as $f$
declare t text := ' ' || btrim(regexp_replace(upper(coalesce(p_text, '')), '[^A-Z0-9]+', ' ', 'g')) || ' '; sq text; v_head text; v_cert boolean; v_tds boolean; n int; v_miss text[] := '{}'; v_name boolean; r record;
  v_how constant text := 'Download our format, fill it in, and upload it signed and stamped on the letterhead.';
begin
  t := regexp_replace(t, '([A-Z])0([A-Z])', '\1O\2', 'g'); sq := replace(t, ' ', ''); v_head := left(t, 260);
  if length(regexp_replace(sq, '[0-9]', '', 'g')) < 40 then
    return jsonb_build_object('ok', false, 'kind', 'unreadable', 'why', 'This file could not be read. Upload the PDF, or a straight and clear photo of the whole page.'); end if;
  v_name := jsonb_array_length(coalesce(p_marks -> 'names', '[]')) = 0 or exists (select 1 from jsonb_array_elements_text(p_marks -> 'names') m where strpos(public._tds_fold(sq), public._tds_fold(m)) > 0);
  -- the certificate itself, not a paper that only mentions it ("Form 16A will follow")
  v_cert := t ~ ' CERTIFICATE (UNDER|U S|US) (SECTION |SEC )?(203|395) ' or t ~ ' FORM (NO )?(16 ?A|131) ' and t ~ ' CERTIFICATE ' and t ~ ' DEDUCTOR ' and t ~ ' DEDUCTEE ';
  if v_cert then
    if not v_name then return jsonb_build_object('ok', false, 'kind', 'not-theirs', 'why', 'This is a TDS certificate, but this customer''s name or PAN is not on it. It may be another customer''s.'); end if;
    return jsonb_build_object('ok', true, 'kind', 'certificate', 'why', null); end if;

  -- our format: at least 5 of its 10 printed lines are there (a scan drops some)
  select count(*) into n from unnest(array['DEDUCTEDONINVOICE', 'HAVEDEDUCTEDTDS', 'AGAINSTINVOICE', 'CONFIRMTHATTDSCERTIFICATE', 'WITHINTHEDUEDATE', 'FORGETTINGTDSCERTIFICATE', 'COMPANYTAN', 'NAMEOFTHEACCOUNTPERSON', 'NONRECEIPTOFTDS', 'OFFICIALCOMPLAINT']) x where strpos(sq, x) > 0;
  if n < 5 then
    if t ~ ' BILL OF LADING | SEA WAYBILL ' and t ~ ' (SHIPPER|CONSIGNEE) ' and t ~ ' (NOTIFY|PORT OF LOADING|VESSEL) ' then
      return jsonb_build_object('ok', false, 'kind', 'bl', 'why', 'This is a bill of lading, not the TDS declaration.'); end if;
    if v_head ~ ' (TAX INVOICE|PROFORMA INVOICE|PROFORMA|DEBIT NOTE|CREDIT NOTE|COMMERCIAL INVOICE) ' and v_head !~ ' (DECLARATION|UNDERTAKING) ' or t ~ ' (HSN|SAC) ' and t ~ ' (CGST|SGST|IGST) ' then
      return jsonb_build_object('ok', false, 'kind', 'invoice', 'why', 'This is an invoice, not the TDS declaration.'); end if;
    if t ~ ' (CHALLAN|ITNS ?281) ' and t ~ ' (BSR|CIN|CHALLAN NO|TAN) ' and t !~ ' (DECLARATION|UNDERTAKING|DECLARE|UNDERTAKE) ' then
      return jsonb_build_object('ok', false, 'kind', 'challan', 'why', 'This is a tax payment challan, not the TDS declaration.'); end if;
    if t !~ ' (DECLARATION|UNDERTAKING|DECLARE|DECLARES|UNDERTAKE|CERTIFY|CERTIFIES) ' and t ~ ' (UTR|NEFT|RTGS|IMPS|REMITTED|REMITTANCE|BENEFICIARY) ' or v_head ~ ' (PAYMENT|REMITTANCE|CREDIT) ADVICE ' and v_head !~ ' (DECLARATION|UNDERTAKING) ' or t ~ ' PAYMENT (SUCCESSFUL|SUCCESS|RECEIPT) ' then
      return jsonb_build_object('ok', false, 'kind', 'advice', 'why', 'This is a payment advice, not the TDS declaration.'); end if;
    if t ~ ' (OPENING|CLOSING) BALANCE ' then return jsonb_build_object('ok', false, 'kind', 'statement', 'why', 'This is a statement of account, not the TDS declaration.'); end if;
    v_tds := t ~ ' (T ?[DO] ?S|TDS[A-Z]{0,2}|TAX(ES)? (WAS |IS |HAS BEEN |HAVE BEEN |SO )?(DEDUCTED|DEDUCTION)( AT)?( THE)? SOURCE|TAX AT SOURCE) ';
    if not v_tds then return jsonb_build_object('ok', false, 'kind', 'other', 'why', 'This is not the TDS declaration. Nothing on it is about TDS.'); end if;
    return jsonb_build_object('ok', false, 'kind', 'not-format', 'why', 'This is about TDS, but it is not on our TDS declaration format. ' || v_how);
  end if;

  if not exists (select 1 from jsonb_array_elements_text(p_marks -> 'us') m where strpos(sq, m) > 0) then return jsonb_build_object('ok', false, 'kind', 'not-us', 'why', 'This declaration is not addressed to us. ' || v_how); end if;
  -- every field has something in it. What is typed is read well; what is written by hand often is not, so it says so
  for r in select * from (values
      ('company name', substring(t from ' COMPANY NAME (.*?) COMPANY PAN'), '[A-Z]{3}'), ('company PAN', substring(t from ' COMPANY PAN(?: NO)? (.*?) COMPANY TAN'), '^\s*([A-Z0-9] ?){10}\s*$'),
      ('company TAN', substring(t from ' COMPANY TAN(?: NO)? (.*?) DEAR '), '^\s*([A-Z0-9] ?){10}\s*$'), ('TDS %', substring(t from ' HAVE DEDUCTED TDS (.*?) AGAINST INVOICE'), '[0-9]'),
      ('invoice number', substring(t from ' AGAINST INVOICE(?: NO)? (.*?) NET AMOUNT'), '[0-9]{3}'), ('net amount', substring(t from ' NET AMOUNT (.*?) TDS AMOUNT'), '[0-9]'),
      ('TDS amount', substring(t from ' TDS AMOUNT (.*?) TOTAL AMOUNT'), '[1-9]'), ('total amount', substring(t from ' TOTAL AMOUNT (.*?) PAID AMOUNT'), '[0-9]'), ('paid amount', substring(t from ' PAID AMOUNT (.*?) WE HEREBY'), '[0-9]'),
      ('contact person', substring(t from ' ACCOUNT PERSON (.*?) TELEPHONE'), '[A-Z]{3}'), ('telephone', substring(t from ' TELEPHONE(?: NO)? (.*?) EMAIL'), '([0-9] ?){8}'), ('email', substring(t from ' EMAIL(?: ID)? (.*?) (?:ADDITIONAL|THANKING)'), '[A-Z0-9]{3}'),
      ('date', substring(t from '^(.*?) TO (?:RKS|KINETIC)'), ' DATE .*[0-9]')) f(label, v, need) loop
    if coalesce(r.v, '') !~ r.need then v_miss := v_miss || r.label; end if; end loop;
  if cardinality(v_miss) > 0 then return jsonb_build_object('ok', false, 'kind', 'not-filled', 'why', 'The declaration is not fully filled in, or this cannot be read: ' || array_to_string(v_miss, ', ') || '. Type it in instead of writing by hand.'); end if;
  -- in the Company Name and PAN lines themselves: a mail address or a letterhead with the name is not enough
  v_name := jsonb_array_length(coalesce(p_marks -> 'names', '[]')) = 0 or exists (select 1 from jsonb_array_elements_text(p_marks -> 'names') m where strpos(public._tds_fold(replace(substring(t from ' COMPANY NAME (.*?) DEAR '), ' ', '')), public._tds_fold(m)) > 0);
  if not v_name then return jsonb_build_object('ok', false, 'kind', 'not-theirs', 'why', 'This declaration does not have this customer''s name or PAN on it. It may be another customer''s.'); end if;
  if not exists (select 1 from jsonb_array_elements_text(p_marks -> 'nums') m where strpos(public._tds_fold(substring(t from ' AGAINST INVOICE(?: NO)? (.*?) NET AMOUNT')), public._tds_fold(m)) > 0) then
    return jsonb_build_object('ok', false, 'kind', 'not-theirs', 'why', 'The invoice number on this declaration is not one of the invoices here.'); end if;
  if coalesce((p_page ->> 'head')::numeric, 0) < 25 then return jsonb_build_object('ok', false, 'kind', 'no-letterhead', 'why', 'This is not on the customer''s letterhead. Print it on the letterhead, sign, stamp and upload it.'); end if;
  if coalesce((p_page ->> 'sign')::numeric, 0) < 30 then return jsonb_build_object('ok', false, 'kind', 'not-signed', 'why', 'This declaration is not signed and stamped.'); end if;
  if coalesce((p_page ->> 'stamp')::numeric, 0) < 40 then return jsonb_build_object('ok', false, 'kind', 'not-stamped', 'why', 'There is no company stamp beside the signature, or it is too faint to see. Sign, stamp and scan it again.'); end if;
  return jsonb_build_object('ok', true, 'kind', 'declaration', 'why', null);
end $f$;

-- ---------- what ties a declaration to its customer and invoice: the name without Pvt Ltd, the PAN, and the numbers of the invoices here
create or replace function public._tds_letter_name(p_name text) returns text language sql immutable set search_path to 'public' as $f$
  select nullif(string_agg(w, '' order by n), '') from (select w, n, row_number() over (order by n) k from regexp_split_to_table(btrim(regexp_replace(upper(coalesce(p_name, '')), '[^A-Z0-9]+', ' ', 'g')), ' ') with ordinality x(w, n)
    where w <> '' and w not in ('M', 'S', 'MS', 'THE', 'AND', 'CO', 'COMPANY', 'PVT', 'PRIVATE', 'P', 'LTD', 'LIMITED', 'LLP', 'INDIA')) q where k <= 2 $f$;
-- the sales invoices the declaration may be for: this invoice, this booking's, or (a customer's own login) that customer's
create or replace function public._tds_letter_invoices(p_tenant uuid, p_ff uuid, p_booking uuid, p_invoice uuid, p_party uuid) returns setof public.invoices language sql stable security definer set search_path to 'public' as $f$
  select i.* from public.invoices i where i.tenant_id = p_tenant and i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and coalesce(i.doc_kind, '') !~* 'credit'
     and case when p_party is not null then i.party_id = p_party else i.id = p_invoice or i.ff_shipment_id = p_ff or i.booking_id = p_booking end $f$;
create or replace function public._tds_letter_marks(p_tenant uuid, p_ff uuid, p_booking uuid, p_invoice uuid, p_party uuid) returns jsonb language sql stable security definer set search_path to 'public' as $f$
  with inv as (select * from public._tds_letter_invoices(p_tenant, p_ff, p_booking, p_invoice, p_party)),
  who as (select f.customer_id::text id from public.ff_shipments f where f.id = p_ff and f.tenant_id = p_tenant union select public.kl_booking_kyc_party(b.id)::text from public.bookings b where b.id = p_booking and b.tenant_id = p_tenant
          union select party_id::text from inv union select p_party::text),
  names as (select unnest(array[public._tds_letter_name(p.legal_name), public._tds_letter_name(p.display_name), p.pan, substr(p.gstin, 3, 10)]) m from public.parties p join who on who.id = p.id::text and p.tenant_id = p_tenant
    union select public._tds_letter_name(i.party_name) from inv i union select public._tds_letter_name(f.customer_name) from public.ff_shipments f where f.id = p_ff and f.tenant_id = p_tenant),
  nums as (select unnest(array[i.invoice_no, i.erp_ref, i.proforma_no, i.zoho_invoice_number]) m from inv i)
  select jsonb_build_object('names', coalesce((select jsonb_agg(distinct regexp_replace(upper(m), '[^A-Z0-9]+', '', 'g')) from names where length(regexp_replace(m, '[^A-Za-z0-9]+', '', 'g')) >= 4), '[]'),
    'nums', coalesce((select jsonb_agg(distinct regexp_replace(upper(m), '[^A-Z0-9]+', '', 'g')) from nums where length(regexp_replace(m, '[^A-Za-z0-9]+', '', 'g')) >= 4), '[]'),
    'us', (select jsonb_build_array(public._tds_letter_name(c.legal_name)) from public.company_settings c where c.tenant_id = p_tenant)) $f$;

-- ---------- what the website prints on the format, one row per invoice. Staff who read invoices get the amounts, other staff leave them blank; a customer gets its own published invoices
create or replace function public.tds_format(p_ff uuid default null, p_booking uuid default null, p_invoice uuid default null, p_ref text default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); v_party uuid := public.rks_portal_party(); v_us jsonb; v_rows jsonb; v_money boolean;
begin
  if auth.uid() is null or v_t is null or not (public.is_staff() or v_party is not null) or not public._tds_scan_on(v_t) then return null; end if;
  if v_party is not null then p_ff := null; p_booking := null; p_invoice := null; elsif p_ff is null and p_booking is null and p_invoice is null then return null; end if;
  v_money := v_party is not null or public.can_read_invoices();
  select jsonb_build_object('name', c.legal_name, 'address', coalesce(nullif(btrim(c.invoice_address), ''), c.corporate_address)) into v_us from public.company_settings c where c.tenant_id = v_t;
  select coalesce(jsonb_agg(x.o order by x.tds desc, x.d desc), '[]') into v_rows from (
    select i.invoice_date d, coalesce(r.tds, 0) > 0 tds, jsonb_build_object('id', i.id, 'no', coalesce(pi.no, i.zoho_invoice_number, i.erp_ref, i.invoice_no), 'date', i.invoice_date, 'customer', coalesce(p.legal_name, i.party_name), 'pan', coalesce(p.pan, substr(p.gstin, 3, 10)),
        'currency', i.currency, 'net', case when v_money then i.subtotal end, 'total', case when v_money then coalesce(i.grand_total, i.total_inr) end, 'tds', case when v_money then r.tds end,
        'rate', case when v_money and r.tds > 0 and i.subtotal > 0 then case when abs(r.tds / i.subtotal * 100 - round(r.tds / i.subtotal * 100, 1)) < 0.03 then round(r.tds / i.subtotal * 100, 1) end end) o
      from public._tds_letter_invoices(v_t, p_ff, p_booking, p_invoice, v_party) i left join public.parties p on p.id = i.party_id and p.tenant_id = v_t
      left join lateral (select sum(tds_amount) tds from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null and r.tds_amount > 0) r on true
      left join lateral (select v.invoice_no no, v.booking_ref from public.rks_portal_invoices() v where v_party is not null and v.id = i.id) pi on true
     where v_party is null or pi.no is not null and (p_ref is null or pi.booking_ref = p_ref) limit 200) x;
  -- a customer whose invoice does not show there yet still gets the format, with the invoice left blank
  return jsonb_build_object('us', v_us, 'invoices', v_rows, 'customer', (select jsonb_build_object('name', p.legal_name, 'pan', coalesce(p.pan, substr(p.gstin, 3, 10))) from public.parties p where p.id = v_party and p.tenant_id = v_t));
end $f$;

-- ---------- asked by the website before a file goes up. p_path = where the file will stand
create or replace function public.tds_letter_check(p_path text, p_text text, p_how text, p_name text, p_ff uuid default null, p_booking uuid default null, p_invoice uuid default null, p_admin_reason text default null, p_page jsonb default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); v_party uuid := public.rks_portal_party(); v jsonb; v_me text; v_reason text := nullif(btrim(p_admin_reason), '');
begin
  if auth.uid() is null or v_t is null or not (public.is_staff() or v_party is not null) then raise exception 'You do not have access to upload documents.' using errcode = 'insufficient_privilege'; end if;
  if not public._tds_scan_on(v_t) then return jsonb_build_object('ok', true, 'kind', 'off'); end if;
  if length(btrim(coalesce(p_path, ''))) < 5 or p_how not in ('text', 'ocr') then raise exception 'The file was not read. Try again.' using errcode = 'check_violation'; end if;
  if v_party is null then
    if p_ff is not null and not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = v_t) or p_booking is not null and not exists (select 1 from public.bookings where id = p_booking and tenant_id = v_t)
       or p_invoice is not null and not exists (select 1 from public.invoices where id = p_invoice and tenant_id = v_t) or p_ff is null and p_booking is null and p_invoice is null then
      raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  else p_ff := null; p_booking := null; p_invoice := null; end if; -- a customer's own login: only its own name and PAN
  v := public._tds_letter_verdict(left(p_text, 40000), public._tds_letter_marks(v_t, p_ff, p_booking, p_invoice, v_party), p_page);
  if v_party is not null and v ->> 'kind' = 'not-theirs' then v := v || jsonb_build_object('why', 'Your company''s name, or the number of one of your invoices with us, is not on this declaration.'); end if;
  if not (v ->> 'ok')::boolean and v_reason is not null then
    if not public.is_admin() then raise exception 'Only an Admin can upload a file that is not passed as the TDS declaration.' using errcode = 'insufficient_privilege'; end if;
    if length(v_reason) < 5 then raise exception 'Say why this file is taken as the TDS declaration.' using errcode = 'check_violation'; end if;
    v := jsonb_build_object('ok', true, 'kind', 'admin', 'why', v ->> 'why');
  else v_reason := null; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.tds_letter_checks (tenant_id, path, file_name, ff_shipment_id, booking_id, invoice_id, how, ok, kind, why, admin_reason, words, page, checked_by, checked_by_name)
  values (v_t, p_path, left(p_name, 200), p_ff, p_booking, p_invoice, p_how, (v ->> 'ok')::boolean, v ->> 'kind', v ->> 'why', v_reason, left(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')), 600), p_page, auth.uid(), v_me);
  return v;
end $f$;
create or replace function public._tds_scan_on(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$ select public._rks_pay_rules(p_tenant) $f$;
create or replace function public._tds_letter_passed(p_tenant uuid, p_path text) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select exists (select 1 from public.tds_letter_checks c where c.tenant_id = p_tenant and c.path = p_path and c.ok) $f$;

-- ---------- nothing is kept as a TDS letter without a yes
create or replace function public.tg_tds_letter_only() returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare v_path text;
begin
  if tg_table_name = 'invoices' then v_path := new.tds_letter ->> 'path';
    if new.tds_letter is null or tg_op = 'UPDATE' and new.tds_letter is not distinct from old.tds_letter then return new; end if;
  else v_path := new.storage_path; end if;
  if public._tds_scan_on(new.tenant_id) and not public._tds_letter_passed(new.tenant_id, v_path) then
    raise exception 'Only our TDS declaration, filled in, signed and stamped, can be kept here, and this file did not pass. Reload the page and upload it again.' using errcode = 'check_violation'; end if;
  return new;
end $f$;
create trigger ae_tds_letter_only before insert or update of slot, storage_path on public.ff_doc_files for each row when (new.slot = 'TDS_LETTER') execute function public.tg_tds_letter_only();
create trigger ae_tds_letter_only before insert or update of doc_type, storage_path on public.booking_documents for each row when (new.doc_type = 'TDS_LETTER') execute function public.tg_tds_letter_only();
create trigger ae_tds_letter_only before insert or update of tds_letter on public.invoices for each row when (new.tds_letter is not null) execute function public.tg_tds_letter_only();

-- ---------- the customer portal: a TDS paper sent, or sent in answer to our asking for one
select pg_temp.swap('public.rks_portal_send_paper(text,text,jsonb,uuid)', '  v_id := public.portal_new_thread(', $b$  if v_type in ('TDS declaration', 'TDS certificate', 'TDS letter') and public._tds_scan_on(public.auth_tenant_id()) and exists (select 1 from jsonb_array_elements(p_files) x where not public._tds_letter_passed(public.auth_tenant_id(), x ->> 'path')) then
    raise exception 'This file did not pass as the TDS declaration. Reload the page and send it again.' using errcode = 'check_violation'; end if;
  v_id := public.portal_new_thread($b$);
select pg_temp.swap('public.portal_reply(uuid,text,jsonb)', '  v_body := nullif(', $b$  if jsonb_array_length(v_files) > 0 and public._tds_scan_on(public.auth_tenant_id()) and exists (select 1 from public.portal_doc_asks a where a.thread_id = p_thread and a.status = 'Open' and a.doc_type ~* '^TDS (declaration|certificate|letter)')
     and exists (select 1 from jsonb_array_elements(v_files) x where not public._tds_letter_passed(public.auth_tenant_id(), x ->> 'path')) then
    raise exception 'This file did not pass as the TDS declaration. Reload the page and send it again.' using errcode = 'check_violation'; end if;
  v_body := nullif($b$);

do $g$ declare f text; begin
  foreach f in array array['_tds_fold(text)', '_tds_letter_verdict(text,jsonb,jsonb)', '_tds_letter_invoices(uuid,uuid,uuid,uuid,uuid)', '_tds_letter_name(text)', '_tds_letter_marks(uuid,uuid,uuid,uuid,uuid)', '_tds_scan_on(uuid)', '_tds_letter_passed(uuid,text)', 'tg_tds_letter_only()'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; end loop;
  foreach f in array array['tds_letter_check(text,text,text,text,uuid,uuid,uuid,text,jsonb)', 'tds_format(uuid,uuid,uuid,text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop;
end $g$;
insert into public._functions_before (migration, signature, body) values (4014, '(done)', 'select 1');
notify pgrst, 'reload schema';
