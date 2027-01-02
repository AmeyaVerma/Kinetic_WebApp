-- 0294 Z3 Zoho drafts (database side).
--  * Invoice draft: the push context now carries the booking (number, type, ports, containers) for the Zoho custom fields, and "Push again"
--    is allowed while Zoho STILL shows the invoice as Draft (the edge function checks Zoho itself before it updates). Once Zoho shows Sent, Paid
--    or Void the ERP refuses: it never changes an issued invoice; a credit note is the way.
--  * Custom field names in Zoho (booking number, direction, containers, POL, POD) are stored as mappings an Admin sets; a field with no mapping is simply not sent.
--  * Vendor / line / CFS bills: a draft BILL in Zoho only on the user's click ("Link to Zoho"), with the booking number as reference. The Zoho vendor contact is picked by the
--    user once and remembered (never matched by name on its own). One draft per bill. Nothing is issued, sent or deleted in Zoho.
-- Payment terms stay held (not sent). Nothing here writes to Zoho; the edge function does, as drafts only.
begin;

-- ===== invoice draft: update-while-Draft + booking context =====
do $$
declare d text := pg_get_functiondef('public.zoho_begin_push(uuid)'::regprocedure); o text := d; s text;
begin
  s := d;
  d := replace(d, 'declare inv public.invoices%rowtype;', 'declare v_update boolean := false; v_ship jsonb; inv public.invoices%rowtype;');
  d := replace(d, $a$if inv.zoho_invoice_id is not null then raise exception 'This invoice is already in Zoho (%).', coalesce(inv.zoho_invoice_number, inv.zoho_invoice_id) using errcode = 'restrict_violation'; end if;$a$,
    $b$if inv.zoho_invoice_id is not null then
    if coalesce(inv.zoho_status, 'Draft') <> 'Draft' then
      raise exception 'This invoice is already issued in Zoho (%, %). It is never changed from here; raise a credit note.', coalesce(inv.zoho_invoice_number, inv.zoho_invoice_id), inv.zoho_status using errcode = 'restrict_violation';
    end if;
    v_update := true;
  end if;$b$);
  d := replace(d, $a$  select coalesce(jsonb_agg(to_jsonb(l) order by l.line_no), '[]'::jsonb) into v_lines$a$,
    $b$  select jsonb_build_object('booking_ref', sh.ref, 'booking_type', sh.booking_type, 'mode', sh.mode, 'origin', sh.origin, 'destination', sh.destination, 'pol', sh.port_of_loading, 'fpod', sh.fpod, 'containers', sh.number_of_containers)
    into v_ship from public.ff_shipments sh where sh.id = inv.ff_shipment_id;
  select coalesce(jsonb_agg(to_jsonb(l) order by l.line_no), '[]'::jsonb) into v_lines$b$);
  d := replace(d, $a$'exception', inv.zoho_exception_at is not null);$a$,
    $b$'exception', inv.zoho_exception_at is not null,
                            'mode', case when v_update then 'update' else 'create' end, 'zoho_invoice_id', inv.zoho_invoice_id, 'ship', v_ship);$b$);
  if d = s or position('v_update := true' in d) = 0 or position('v_ship' in d) = 0 or position('''mode'', case' in d) = 0 or position('v_ship jsonb' in d) = 0 then raise exception 'zoho_begin_push patch did not apply'; end if;
  execute d;
end $$;

-- ===== Zoho custom-field names (Admin sets them once) =====
alter table public.zoho_mappings drop constraint if exists zoho_mappings_kind_check;
alter table public.zoho_mappings add constraint zoho_mappings_kind_check check (kind = any (array['tax'::text, 'currency'::text, 'custom_field'::text]));

create or replace function public.zoho_set_custom_field(p_key text, p_api_name text) returns void
language plpgsql security definer set search_path to 'public' as $function$
begin
  if not public.acc_gate('settings.zoho.use', public.auth_role() = 'admin') then raise exception 'Only an Admin can set the Zoho custom fields.' using errcode = 'insufficient_privilege'; end if;
  if p_key not in ('booking_number', 'direction', 'containers', 'pol', 'pod') then raise exception 'Unknown custom field.' using errcode = 'check_violation'; end if;
  delete from public.zoho_mappings where tenant_id = public.auth_tenant_id() and kind = 'custom_field' and key = p_key;
  if coalesce(trim(p_api_name), '') <> '' then
    insert into public.zoho_mappings (tenant_id, kind, key, zoho_id, zoho_name) values (public.auth_tenant_id(), 'custom_field', p_key, trim(p_api_name), trim(p_api_name));
  end if;
end $function$;
revoke all on function public.zoho_set_custom_field(text, text) from public, anon;
grant execute on function public.zoho_set_custom_field(text, text) to authenticated;

-- ===== bills =====
create table if not exists public.zoho_bills (
  bill_id uuid primary key references public.vendor_bills(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id),
  zoho_bill_id text, zoho_bill_number text, zoho_status text default 'Draft',
  attempt_at timestamptz, attempts int not null default 0,
  pushed_at timestamptz, pushed_by text, last_read_at timestamptz,
  attachment_note text
);
create table if not exists public.zoho_vendor_links (
  tenant_id uuid not null references public.tenants(id),
  vendor_key text not null,
  vendor_name text, zoho_contact_id text not null, linked_by text, linked_at timestamptz not null default now(),
  primary key (tenant_id, vendor_key)
);
alter table public.zoho_bills enable row level security;
alter table public.zoho_vendor_links enable row level security;
create policy read_zoho_bills on public.zoho_bills for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()));
create policy read_zoho_vendor_links on public.zoho_vendor_links for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.zoho.view', public.auth_role() in ('admin', 'finance'))));

create or replace function public.zoho_begin_bill(p_bill uuid, p_contact text default null, p_contact_name text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare b public.vendor_bills%rowtype; v_t uuid := public.auth_tenant_id(); v_key text; v_cz text; v_lines jsonb; v_ship jsonb; zb public.zoho_bills%rowtype; v_prev boolean; v_me text; v_missing text[] := '{}';
begin
  if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Only Finance or an Admin can save a bill draft in Zoho.' using errcode = 'insufficient_privilege'; end if;
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  select * into b from public.vendor_bills where id = p_bill and tenant_id = v_t;
  if not found then raise exception 'That bill does not exist.' using errcode = 'no_data_found'; end if;
  if b.status in ('Rejected', 'Waiting', 'Variance') then raise exception 'Only an approved bill is sent to Zoho (this one is %).', b.status using errcode = 'restrict_violation'; end if;
  select * into zb from public.zoho_bills where bill_id = b.id;
  v_prev := found;
  if v_prev and zb.zoho_bill_id is not null then raise exception 'This bill is already in Zoho (%). It is saved there once.', coalesce(zb.zoho_bill_number, zb.zoho_bill_id) using errcode = 'restrict_violation'; end if;
  v_key := lower(regexp_replace(coalesce(b.vendor_name, ''), '[^a-zA-Z0-9]', '', 'g'));
  if v_key = '' then raise exception 'The bill has no vendor name.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_contact), '') <> '' then
    select name into v_me from public.profiles where id = auth.uid();
    insert into public.zoho_vendor_links (tenant_id, vendor_key, vendor_name, zoho_contact_id, linked_by) values (v_t, v_key, b.vendor_name, trim(p_contact), coalesce(v_me, 'user'))
    on conflict (tenant_id, vendor_key) do update set zoho_contact_id = excluded.zoho_contact_id, linked_by = excluded.linked_by, linked_at = now();
  end if;
  select zoho_contact_id into v_cz from public.zoho_vendor_links where tenant_id = v_t and vendor_key = v_key;
  if v_cz is null then v_missing := array_append(v_missing, 'the vendor''s Zoho contact (choose it once)'); end if;
  if b.bill_no is null and b.vendor_invoice_no is null then v_missing := array_append(v_missing, 'the bill number'); end if;
  if b.ff_shipment_id is null then v_missing := array_append(v_missing, 'the booking'); end if;
  select coalesce(jsonb_agg(to_jsonb(l) order by l.line_no), '[]'::jsonb) into v_lines from public.vendor_bill_lines l where l.bill_id = b.id;
  if jsonb_array_length(v_lines) = 0 and coalesce(b.amount, 0) <= 0 then v_missing := array_append(v_missing, 'an amount'); end if;
  if array_length(v_missing, 1) > 0 then raise exception 'Cannot save the bill in Zoho yet. Missing: %.', array_to_string(v_missing, '; ') using errcode = 'restrict_violation'; end if;
  select jsonb_build_object('booking_ref', sh.ref, 'booking_type', sh.booking_type, 'mode', sh.mode, 'origin', sh.origin, 'destination', sh.destination, 'pol', sh.port_of_loading, 'fpod', sh.fpod, 'containers', sh.number_of_containers)
    into v_ship from public.ff_shipments sh where sh.id = b.ff_shipment_id;
  insert into public.zoho_bills (bill_id, tenant_id, attempt_at, attempts) values (b.id, v_t, now(), 1)
  on conflict (bill_id) do update set attempt_at = now(), attempts = public.zoho_bills.attempts + 1;
  return jsonb_build_object('bill', to_jsonb(b), 'lines', v_lines, 'zoho_contact_id', v_cz, 'ship', v_ship, 'search_first', v_prev);
end $function$;

create or replace function public.record_zoho_bill(p_bill uuid, p_zoho_id text, p_number text, p_status text, p_by text default null, p_attachment_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $function$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the Zoho link can record this.' using errcode = 'insufficient_privilege'; end if;
  update public.zoho_bills set zoho_bill_id = p_zoho_id, zoho_bill_number = p_number, zoho_status = coalesce(p_status, 'Draft'), pushed_at = now(), pushed_by = p_by, last_read_at = now(), attachment_note = p_attachment_note where bill_id = p_bill;
end $function$;
revoke all on function public.zoho_begin_bill(uuid, text, text) from public, anon;
revoke all on function public.record_zoho_bill(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.zoho_begin_bill(uuid, text, text) to authenticated;
grant execute on function public.record_zoho_bill(uuid, text, text, text, text, text) to service_role;

commit;
