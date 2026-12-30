-- 4062 (kr/111, 30 Dec 2026): the freight certificate of a Kinetic NVOCC import, made in the same window as at RKS. Undo: 4062_undo.sql. Run before the website.
-- The freight is the Sell the Admins entered on the booking and nothing else (siddharth, 30 Dec); the database compares it again when the certificate is issued.
-- One number line for all of Kinetic's certificates (the one Kinetic freight already uses). A re-issue keeps its number and is the next revision; the older PDF stays.
do $once$ begin if exists (select 1 from public._functions_before where migration = 4062 and signature = '(done)') then raise exception '4062 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s';
insert into public._functions_before (migration, signature, body) values (4062, 'public.kl_cert_freight(uuid)', pg_get_functiondef('public.kl_cert_freight(uuid)'::regprocedure));

create table public.kl_doc_drafts (
  booking_id uuid not null references public.bookings(id) on delete cascade, slot text not null check (slot in ('FREIGHT_CERT')), tenant_id uuid not null references public.tenants(id),
  payload jsonb not null, saved_by uuid, saved_by_name text, saved_at timestamptz not null default now(), primary key (booking_id, slot));
alter table public.kl_doc_drafts enable row level security;
revoke all on public.kl_doc_drafts from public, anon, authenticated;

-- may this person make a certificate on this booking? gives the booking back
create or replace function public._kl_cert_booking(p_booking uuid) returns public.bookings language plpgsql stable security definer set search_path to 'public' as $$
declare b public.bookings%rowtype;
begin
  select * into b from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id() and module = 'nvocc';
  if not found or not public._kl_feature(b.tenant_id, 'nv_freight_certificate') or not public.can_write_documents() or public._portal_fenced() then raise exception 'You cannot make a freight certificate here.' using errcode = 'insufficient_privilege'; end if;
  return b;
end $$;
revoke all on function public._kl_cert_booking(uuid) from public, anon, authenticated;

create or replace function public.kl_cert_freight(p_booking uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare b public.bookings%rowtype := public._kl_cert_booking(p_booking); v_lines jsonb; v_total numeric; v_other text; v_inv numeric; v_nos text;
begin
  if b.direction is distinct from 'Import' then return jsonb_build_object('problem', 'A freight certificate is for imports.'); end if;
  if coalesce(b.cancelled, false) or coalesce(b.voided, false) then return jsonb_build_object('problem', 'The booking is cancelled.'); end if;
  -- the sell only: never the buy, never a line of 0
  select jsonb_agg(jsonb_build_object('qty', case when c.per_box > 0 then round(c.amount / c.per_box, 2) else 1 end, 'per_box', coalesce(c.per_box > 0, false), 'rate', case when c.per_box > 0 then c.per_box else c.amount end, 'amount', round(c.amount, 2)) order by c.amount desc, c.id),
         sum(round(c.amount, 2)), min(c.currency) filter (where coalesce(c.currency, 'USD') <> 'USD')
    into v_lines, v_total, v_other from public.booking_charges c where c.booking_id = b.id and c.type = 'sell' and c.charge_name ilike '%ocean freight%' and c.amount > 0;
  if v_lines is null then return jsonb_build_object('problem', 'The Sell is not entered on this booking yet. An Admin enters it in the Rates card on Overview.', 'terms', public._freight_terms(b.freight_terms)); end if;
  if v_other is not null then return jsonb_build_object('problem', 'The Sell on this booking is in ' || v_other || '. A freight certificate is always in USD, so an Admin has to enter it in USD.', 'terms', public._freight_terms(b.freight_terms)); end if;
  -- the certificate gives the rate per container only: one amount for the shipment is that rate only when it has one box
  if exists (select 1 from jsonb_array_elements(v_lines) x where not (x ->> 'per_box')::boolean) and coalesce(b.container_qty, 0) <> 1 then
    return jsonb_build_object('problem', 'The Sell on this booking is one amount for the whole shipment. An Admin enters it per container in the Rates card on Overview.', 'terms', public._freight_terms(b.freight_terms)); end if;
  -- said, not a stop: an invoice from before that carries another freight
  select sum(l.qty * l.rate * (1 - coalesce(l.discount / nullif(l.amount, 0), 0))), string_agg(distinct coalesce(i.erp_ref, i.invoice_no), ', ') into v_inv, v_nos from public.invoices i join public.invoice_lines l on l.invoice_id = i.id
   where i.booking_id = b.id and i.ff_shipment_id is null and public._invoice_live_sale(i) and i.doc_kind = 'Tax Invoice' and i.locked_at is not null and l.currency = 'USD' and l.particulars ~* 'freight' and l.particulars !~* 'certificate';
  return jsonb_build_object('lines', v_lines, 'amount', v_total, 'currency', 'USD', 'terms', public._freight_terms(b.freight_terms),
    'note', case when v_inv > 0 and abs(v_inv - v_total) > 0.01 then format('Invoice %s has USD %s for freight, the Sell is USD %s.', v_nos, to_char(v_inv, 'FM999,999,990.00'), to_char(v_total, 'FM999,999,990.00')) end);
end $$;

-- what the window starts from: the next number or revision, the saved draft, and what was issued last
create or replace function public.kl_cert_state(p_booking uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare b public.bookings%rowtype := public._kl_cert_booking(p_booking); p record; d record;
begin
  select v.version, v.snapshot into p from public.document_versions v where v.booking_id = b.id and v.doc_type = 'freight_cert' order by v.version desc limit 1;
  select x.payload, x.saved_by_name, x.saved_at into d from public.kl_doc_drafts x where x.booking_id = b.id and x.slot = 'FREIGHT_CERT';
  return jsonb_build_object('number', coalesce(p.snapshot ->> 'number', public.ff_doc_number_preview('FREIGHT_CERT')), 'revision', coalesce(p.version, 0), 'existing', p.version is not null, 'prior', p.snapshot,
    'draft', case when d.payload is not null then jsonb_build_object('payload', d.payload, 'saved_by_name', d.saved_by_name, 'saved_at', d.saved_at) end);
end $$;

create or replace function public.kl_cert_draft(p_booking uuid, p_payload jsonb) returns void language plpgsql security definer set search_path to 'public' as $$
declare b public.bookings%rowtype := public._kl_cert_booking(p_booking);
begin
  if p_payload is null then delete from public.kl_doc_drafts where booking_id = b.id and slot = 'FREIGHT_CERT'; return; end if;
  if jsonb_typeof(p_payload) <> 'object' or length(p_payload::text) > 200000 then raise exception 'This draft cannot be saved.' using errcode = 'check_violation'; end if;
  insert into public.kl_doc_drafts (booking_id, slot, tenant_id, payload, saved_by, saved_by_name) values (b.id, 'FREIGHT_CERT', b.tenant_id, p_payload, auth.uid(), coalesce((select name from public.profiles where id = auth.uid()), 'Staff'))
  on conflict (booking_id, slot) do update set payload = excluded.payload, saved_by = excluded.saved_by, saved_by_name = excluded.saved_by_name, saved_at = now();
end $$;

create or replace function public.kl_cert_issue(p_booking uuid, p_expected text, p_revision int, p_payload jsonb, p_path text, p_name text) returns text language plpgsql security definer set search_path to 'public' as $$
declare b public.bookings%rowtype := public._kl_cert_booking(p_booking); f jsonb; p record; v_no text; v_rev int; v_fy text := public.fy_code(); v_line numeric[]; v_sell numeric[];
begin
  perform 1 from public.bookings where id = b.id for update;
  f := public.kl_cert_freight(b.id);
  if f ->> 'problem' is not null then raise exception '%', f ->> 'problem' using errcode = 'restrict_violation'; end if;
  if btrim(coalesce(p_payload ->> 'bl_no', '')) = '' then raise exception 'Bill of lading number is required.' using errcode = 'check_violation'; end if;
  if jsonb_typeof(p_payload -> 'containers') is distinct from 'array' or jsonb_array_length(p_payload -> 'containers') = 0 then raise exception 'At least one container is required.' using errcode = 'check_violation'; end if;
  if coalesce(p_payload ->> 'terms', '') not in ('Prepaid', 'Collect') then raise exception 'Choose Prepaid or Collect.' using errcode = 'check_violation'; end if;
  -- the rates per container are the Sell, whatever the window sent; the certificate holds no amount and no total
  select array_agg(case when replace(x ->> 'rate', ',', '') ~ '^\d+(\.\d+)?$' then replace(x ->> 'rate', ',', '')::numeric end order by replace(x ->> 'rate', ',', '')) into v_line from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'freight') = 'array' then p_payload -> 'freight' else '[]' end) x;
  select array_agg(round((x ->> 'rate')::numeric, 2) order by to_char((x ->> 'rate')::numeric, 'FM999999999990.00')) into v_sell from jsonb_array_elements(f -> 'lines') x;
  if p_payload ->> 'currency' is distinct from 'USD' or v_line is distinct from v_sell or p_payload ? 'total' then
    raise exception 'The freight on a certificate is the Sell of the booking, USD % per container. Close this window and open it again.', (select string_agg(to_char(n, 'FM999,999,990.00'), ' and ') from unnest(v_sell) n) using errcode = 'restrict_violation'; end if;
  if p_path not like b.id::text || '/freight_cert/%' or not exists (select 1 from storage.objects o where o.bucket_id = 'generated-documents' and o.name = p_path) then raise exception 'The file did not finish uploading. Press Issue again.' using errcode = 'restrict_violation'; end if;
  select v.version, v.snapshot ->> 'number' no into p from public.document_versions v where v.booking_id = b.id and v.doc_type = 'freight_cert' order by v.version desc limit 1;
  if found then v_no := p.no; v_rev := p.version;
  else v_rev := 0; v_no := public._doc_prefix(b.tenant_id) || '/FC/20' || substr(v_fy, 1, 2) || '-' || substr(v_fy, 3, 2) || '/' || lpad(public.next_document_number('rks_fc', v_fy)::text, 4, '0'); end if;
  if v_no is distinct from p_expected or v_rev is distinct from p_revision or p_payload ->> 'number' is distinct from v_no then
    raise exception 'The number or revision moved on (now % rev %). Open the window again and issue.', v_no, v_rev using errcode = 'restrict_violation'; end if;
  insert into public.document_versions (tenant_id, booking_id, doc_type, equipment_group, version, snapshot, file_name, storage_path, generated_by) values (b.tenant_id, b.id, 'freight_cert', '', v_rev + 1, p_payload, left(p_name, 200), p_path, auth.uid());
  delete from public.kl_doc_drafts where booking_id = b.id and slot = 'FREIGHT_CERT';
  return v_no;
end $$;
revoke all on function public.kl_cert_state(uuid), public.kl_cert_draft(uuid, jsonb), public.kl_cert_issue(uuid, text, int, jsonb, text, text) from public, anon;
grant execute on function public.kl_cert_state(uuid), public.kl_cert_draft(uuid, jsonb), public.kl_cert_issue(uuid, text, int, jsonb, text, text) to authenticated;

-- a certificate comes from kl_cert_issue only: a row typed straight into the table would skip the number and the Sell
create or replace function public.tg_kl_cert_only_issued() returns trigger language plpgsql set search_path to 'public' as $$
begin if current_user in ('authenticated', 'anon') then raise exception 'Issue the freight certificate from its own window.' using errcode = 'insufficient_privilege'; end if; return new; end $$;
create trigger ad_kl_cert_only_issued before insert on public.document_versions for each row when (new.doc_type = 'freight_cert') execute function public.tg_kl_cert_only_issued();

-- the switch: what it was is kept for the undo
insert into public._functions_before (migration, signature, body) select 4062, '(switch) ' || s.tenant_id, s.value::text from public.kl_settings s where s.key = 'nv_freight_certificate';
update public.kl_settings set value = 'true', updated_at = now(), updated_by = 'migration 4062' where key = 'nv_freight_certificate';

insert into public._functions_before (migration, signature, body) values (4062, '(done)', 'select 1');
notify pgrst, 'reload schema';
