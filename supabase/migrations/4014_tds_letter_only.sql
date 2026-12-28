-- 4014 · Only a real TDS letter is taken as one (Siddharth, 28 Dec: "put a scanner on the tds letter upload, we want the tds letter only"). RKS and Kinetic; Fedrex as before.
-- The website reads the file (its text, or OCR of a scan or photo) and asks tds_letter_check. That says yes to a TDS declaration, letter or certificate (Form 16A, or its new number)
--   which names the customer or one of the booking's own numbers, and says why not for anything else (payment advice, invoice, BL, challan, bank statement, a letter about no TDS).
-- Each answer is kept with who asked. The three places a letter can stand (freight file, NVOCC document, invoice) and the customer portal take a file only when it passed, so no
--   other door goes round it. An Admin can let one file through with a reason. The letter itself stays optional and holds nothing back. Letters already there are not touched.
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
  admin_reason text, words text, checked_by uuid not null, checked_by_name text, checked_at timestamptz not null default now());
comment on table public.tds_letter_checks is '4014: every file offered as a TDS letter, the answer, and who offered it. words = the start of what was read.';
create index if not exists tds_letter_checks_path on public.tds_letter_checks (tenant_id, path) where ok;
alter table public.tds_letter_checks enable row level security;
revoke all on public.tds_letter_checks from public, anon, authenticated; -- only through the functions below
grant select on public.tds_letter_checks to authenticated;
create policy "tds letter checks read" on public.tds_letter_checks for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));

-- ---------- what the words say. p_marks: names, PANs and numbers, one of which must stand on it (squeezed: capitals and digits only)
create or replace function public._tds_letter_verdict(p_text text, p_marks text[]) returns jsonb language plpgsql immutable set search_path to 'public' as $f$
declare t text := ' ' || btrim(regexp_replace(upper(coalesce(p_text, '')), '[^A-Z0-9]+', ' ', 'g')) || ' '; sq text := replace(t, ' ', ''); v_tds boolean; v_cert boolean; v_letter boolean; v_cut boolean; v_head text;
begin
  t := regexp_replace(t, '([A-Z])0([A-Z])', '\1O\2', 'g'); v_head := left(t, 260); -- a scan reads the letter O as a zero
  if length(regexp_replace(sq, '[0-9]', '', 'g')) < 40 then
    return jsonb_build_object('ok', false, 'kind', 'unreadable', 'why', 'This file could not be read. Upload the PDF, or a straight and clear photo of the whole page.'); end if;
  v_tds := t ~ ' (T ?[D0O] ?S|TDS[A-Z]{0,2}|TAX(ES)? (WAS |IS |HAS BEEN |HAVE BEEN |SO )?(DEDUCTED|DEDUCTIBLE|DEDUCTION)( AND COLLECTED)?( AT)?( THE)? SOURCE|TAX(ES)? AT SOURCE|DEDUCTION OF (INCOME )?TAX( AT SOURCE)?) ' or t ~ ' (DEDUCTED|DEDUCT) .{0,60}(INCOME TAX|SECTION 19[0-9])';
  -- the form itself, not a paper that only mentions it ("Form 16A will follow")
  v_cert := t ~ ' CERTIFICATE (UNDER|U S|US) (SECTION |SEC )?(203|395) ' or t ~ ' FORM (NO )?(16 ?A|131) ' and t ~ ' (CERTIFICATE|CERTIFICAT) ' and t ~ ' DEDUCTOR ' and t ~ ' DEDUCTEE ';
  v_letter := t ~ ' (DECLAR(E|ES|ED|ATION|ING)|UNDERTAK(E|ES|EN|ING)|CERTIFY|CERTIFIES|HEREBY|CONFIRM(S|ED|ING|ATION)?|WHOMSOEVER|DEAR (SIR|SIRS|MADAM|TEAM|SIR MADAM)) ';
  v_cut := t ~ ' (WE|I|US|COMPANY|HAVE|HAS|HAD|BEEN|WILL|SHALL|WOULD|IS|ARE|WAS|LTD|LIMITED|LLP) (ALSO |DULY |HEREBY |ALREADY |BE |BEEN )*(DEDUCT|DEDUCTED|DEDUCTING|DEPOSIT|DEPOSITED) '
        or t ~ ' (TDS|TAX) .{0,80}(DEDUCTED|DEPOSITED|DEDUCTION)' or t ~ ' (DEDUCTED|DEDUCTION|DEDUCTING) .{0,60}(TDS|TAX) ' or t ~ ' TDS (DECLARATION|UNDERTAKING|LETTER|CONFIRMATION) ';

  if not v_cert then
    if t ~ ' BILL OF LADING | SEA WAYBILL ' and t ~ ' (SHIPPER|CONSIGNEE) ' and t ~ ' (NOTIFY|PORT OF LOADING|VESSEL) ' then
      return jsonb_build_object('ok', false, 'kind', 'bl', 'why', 'This is a bill of lading, not a TDS letter.'); end if;
    if v_head ~ ' (TAX INVOICE|PROFORMA INVOICE|PROFORMA|DEBIT NOTE|CREDIT NOTE|COMMERCIAL INVOICE) ' and v_head !~ ' (DECLARATION|UNDERTAKING|CERTIFICATE) ' and t ~ ' (HSN|SAC|CGST|SGST|IGST|INCOTERMS?) ' or t ~ ' (HSN|SAC) ' and t ~ ' (CGST|SGST|IGST) ' then
      return jsonb_build_object('ok', false, 'kind', 'invoice', 'why', 'This is an invoice, not a TDS letter.'); end if;
    if t ~ ' (CHALLAN|ITNS ?281) ' and t ~ ' (BSR|CIN|CHALLAN NO|TAN) ' and not (v_letter and v_cut and t ~ ' (DECLARATION|UNDERTAKING|DECLARE|UNDERTAKE) ') then
      return jsonb_build_object('ok', false, 'kind', 'challan', 'why', 'This is a tax payment challan, not the customer''s TDS letter or Form 16A.'); end if;
    if v_head ~ ' (PAYMENT|REMITTANCE|CREDIT) ADVICE ' and v_head !~ ' (DECLARATION|UNDERTAKING) ' or t !~ ' (DECLARATION|DECLARE|DECLARES|UNDERTAKING|UNDERTAKE|CERTIFY|CERTIFIES|HEREBY|CONFIRM|CONFIRMS|WHOMSOEVER) ' and t ~ ' (UTR|NEFT|RTGS|IMPS|REMITTED|REMITTANCE) '
       or t ~ ' (PAYMENT|REMITTANCE|CREDIT) ADVICE | ADVICE OF PAYMENT | PAYMENT (RECEIPT|SUCCESSFUL|SUCCESS|CONFIRMATION) | (TRANSACTION|TRANSFER) (SUCCESSFUL|SUCCESS|RECEIPT|DETAILS) | BENEFICIARY (NAME|A C|ACCOUNT|BANK) ' and t !~ ' (DECLARATION|UNDERTAKING|DECLARE|DECLARES|UNDERTAKE|CERTIFY|CERTIFIES) ' then
      return jsonb_build_object('ok', false, 'kind', 'advice', 'why', 'This is a payment advice, not a TDS letter.'); end if;
    if t ~ ' (OPENING|CLOSING) BALANCE ' and t ~ ' (STATEMENT|LEDGER|WITHDRAWALS?|DEBIT) ' then
      return jsonb_build_object('ok', false, 'kind', 'statement', 'why', 'This is a statement of account, not a TDS letter.'); end if;
  end if;
  if not v_tds and not v_cert then return jsonb_build_object('ok', false, 'kind', 'other', 'why', 'Nothing on this file is about TDS.'); end if;
  if not v_cert and t ~ ' ((DO|NOT TO|SHOULD|SHALL|MAY|NEED|PLEASE|KINDLY) (NOT |TO )?(DEDUCT|BE DEDUCTED)|NOT (TO )?DEDUCT|NON DEDUCTION|WITHOUT (ANY )?(DEDUCTION|DEDUCTING)|NO (TDS|TAX) (SHOULD|SHALL|IS|TO|NEED|HAS|WAS)|NIL (TDS|DEDUCTION)|LOWER DEDUCTION) '
     and t ~ ' (NOT|NON|WITHOUT|NO|NIL|LOWER) ' and t !~ ' (HAVE|HAS|HAD|DULY|BEEN) (ALREADY |DULY |BEEN )*DEDUCTED ' then
    return jsonb_build_object('ok', false, 'kind', 'no-tds', 'why', 'This letter asks for no TDS to be deducted. It does not say that the customer deducted TDS on our invoice.'); end if;
  if not v_cert and not (v_letter and v_cut) then
    return jsonb_build_object('ok', false, 'kind', 'other', 'why', 'TDS is mentioned, but this is not a declaration, letter or certificate that TDS was deducted.'); end if;
  if coalesce(cardinality(p_marks), 0) > 0 and not exists (select 1 from unnest(p_marks) m where length(m) >= 4 and strpos(sq, m) > 0) then
    return jsonb_build_object('ok', false, 'kind', 'not-theirs', 'why', 'This is a TDS letter, but this customer''s name, PAN or invoice number is not on it. It may be another customer''s.'); end if;
  return jsonb_build_object('ok', true, 'kind', case when v_cert then 'certificate' else 'declaration' end, 'why', null);
end $f$;

-- ---------- what ties a letter to its customer: the name without Pvt Ltd, the PAN, and the numbers of this booking and its invoices
create or replace function public._tds_letter_name(p_name text) returns text language sql immutable set search_path to 'public' as $f$
  select nullif(string_agg(w, '' order by n), '') from (select w, n, row_number() over (order by n) k from regexp_split_to_table(btrim(regexp_replace(upper(coalesce(p_name, '')), '[^A-Z0-9]+', ' ', 'g')), ' ') with ordinality x(w, n)
    where w <> '' and w not in ('M', 'S', 'MS', 'THE', 'AND', 'CO', 'COMPANY', 'PVT', 'PRIVATE', 'P', 'LTD', 'LIMITED', 'LLP', 'INDIA')) q where k <= 2 $f$;
create or replace function public._tds_letter_marks(p_tenant uuid, p_ff uuid, p_booking uuid, p_invoice uuid, p_party uuid) returns text[] language sql stable security definer set search_path to 'public' as $f$
  with inv as (select i.* from public.invoices i where i.tenant_id = p_tenant and i.type = 'AR' and i.deleted_at is null and (i.id = p_invoice or i.ff_shipment_id = p_ff or i.booking_id = p_booking)),
  who as (select f.customer_id::text id from public.ff_shipments f where f.id = p_ff and f.tenant_id = p_tenant union select public.kl_booking_kyc_party(b.id)::text from public.bookings b where b.id = p_booking and b.tenant_id = p_tenant
          union select party_id::text from inv union select p_party::text),
  raw as (select unnest(array[public._tds_letter_name(p.legal_name), public._tds_letter_name(p.display_name), p.pan, substr(p.gstin, 3, 10)]) m from public.parties p join who on who.id = p.id::text and p.tenant_id = p_tenant
    union select public._tds_letter_name(i.party_name) from inv i union select unnest(array[i.invoice_no, i.erp_ref, i.proforma_no, i.zoho_invoice_number]) from inv i
    union select public._tds_letter_name(f.customer_name) from public.ff_shipments f where f.id = p_ff and f.tenant_id = p_tenant
    union select unnest(array[f.ref, f.hbl_no, f.mbl_no]) from public.ff_shipments f where f.id = p_ff and f.tenant_id = p_tenant union select b.booking_ref from public.bookings b where b.id = p_booking and b.tenant_id = p_tenant)
  select coalesce(array_agg(distinct x) filter (where length(x) >= 4), '{}') from (select regexp_replace(upper(m), '[^A-Z0-9]+', '', 'g') x from raw where m is not null) q $f$;

-- ---------- asked by the website before a file goes up. p_path = where the file will stand
create or replace function public.tds_letter_check(p_path text, p_text text, p_how text, p_name text, p_ff uuid default null, p_booking uuid default null, p_invoice uuid default null, p_admin_reason text default null) returns jsonb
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
  v := public._tds_letter_verdict(left(p_text, 40000), public._tds_letter_marks(v_t, p_ff, p_booking, p_invoice, v_party));
  if v_party is not null and v ->> 'kind' = 'not-theirs' then v := v || jsonb_build_object('why', 'Your company''s name or PAN is not on this letter.'); end if;
  if not (v ->> 'ok')::boolean and v_reason is not null then
    if not public.is_admin() then raise exception 'Only an Admin can upload a file that is not read as a TDS letter.' using errcode = 'insufficient_privilege'; end if;
    if length(v_reason) < 5 then raise exception 'Say why this file is the TDS letter.' using errcode = 'check_violation'; end if;
    v := jsonb_build_object('ok', true, 'kind', 'admin', 'why', v ->> 'why');
  else v_reason := null; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.tds_letter_checks (tenant_id, path, file_name, ff_shipment_id, booking_id, invoice_id, how, ok, kind, why, admin_reason, words, checked_by, checked_by_name)
  values (v_t, p_path, left(p_name, 200), p_ff, p_booking, p_invoice, p_how, (v ->> 'ok')::boolean, v ->> 'kind', v ->> 'why', v_reason, left(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')), 600), auth.uid(), v_me);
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
    raise exception 'Only a TDS letter can be kept here, and this file was not read as one. Reload the page and upload it again.' using errcode = 'check_violation'; end if;
  return new;
end $f$;
create trigger ae_tds_letter_only before insert or update of slot, storage_path on public.ff_doc_files for each row when (new.slot = 'TDS_LETTER') execute function public.tg_tds_letter_only();
create trigger ae_tds_letter_only before insert or update of doc_type, storage_path on public.booking_documents for each row when (new.doc_type = 'TDS_LETTER') execute function public.tg_tds_letter_only();
create trigger ae_tds_letter_only before insert or update of tds_letter on public.invoices for each row when (new.tds_letter is not null) execute function public.tg_tds_letter_only();

-- ---------- the customer portal: a TDS paper sent, or sent in answer to our asking for one
select pg_temp.swap('public.rks_portal_send_paper(text,text,jsonb,uuid)', '  v_id := public.portal_new_thread(', $b$  if v_type in ('TDS declaration', 'TDS certificate', 'TDS letter') and public._tds_scan_on(public.auth_tenant_id()) and exists (select 1 from jsonb_array_elements(p_files) x where not public._tds_letter_passed(public.auth_tenant_id(), x ->> 'path')) then
    raise exception 'This file was not read as a TDS letter. Reload the page and send it again.' using errcode = 'check_violation'; end if;
  v_id := public.portal_new_thread($b$);
select pg_temp.swap('public.portal_reply(uuid,text,jsonb)', '  v_body := nullif(', $b$  if jsonb_array_length(v_files) > 0 and public._tds_scan_on(public.auth_tenant_id()) and exists (select 1 from public.portal_doc_asks a where a.thread_id = p_thread and a.status = 'Open' and a.doc_type ~* '^TDS (declaration|certificate|letter)')
     and not exists (select 1 from jsonb_array_elements(v_files) x where public._tds_letter_passed(public.auth_tenant_id(), x ->> 'path')) then
    raise exception 'This file was not read as a TDS letter. Reload the page and send it again.' using errcode = 'check_violation'; end if;
  v_body := nullif($b$);

do $g$ declare f text; begin
  foreach f in array array['_tds_letter_verdict(text,text[])', '_tds_letter_name(text)', '_tds_letter_marks(uuid,uuid,uuid,uuid,uuid)', '_tds_scan_on(uuid)', '_tds_letter_passed(uuid,text)', 'tg_tds_letter_only()'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; end loop;
  f := 'tds_letter_check(text,text,text,text,uuid,uuid,uuid,text)'; execute 'revoke all on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated';
end $g$;
insert into public._functions_before (migration, signature, body) values (4014, '(done)', 'select 1');
notify pgrst, 'reload schema';
