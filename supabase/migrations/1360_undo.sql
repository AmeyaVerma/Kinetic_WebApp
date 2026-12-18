-- 1360 undo: put the three shared functions back exactly as they were before 1360 and drop what 1360 added.
-- Run 1361_undo.sql first (a column cannot be dropped while NVOCC RKS bookings still use it).

drop trigger if exists a00_kl_nvocc_guard on public.ff_shipments;
drop trigger if exists zz_kl_nvocc_twin on public.ff_shipments;
drop trigger if exists zz_kl_nvocc_box_sync on public.booking_containers;
drop trigger if exists a01_kl_nvocc_box_only on public.ff_containers;
drop function if exists public.kl_nvocc_guard();
drop function if exists public.kl_nvocc_twin();
drop function if exists public.kl_nvocc_twin_values(public.ff_shipments);
drop function if exists public.kl_nvocc_box_sync();
drop function if exists public.kl_nvocc_box_only();
drop function if exists public.kl_type_group(text);
drop function if exists public.kl_num(text);

-- put the two invoice-line link functions back as they were
CREATE OR REPLACE FUNCTION public.kl_link_detention_line()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i record; v_box text;
begin
  if new.particulars is null or new.particulars not ilike 'Detention %' then return new; end if;
  select x.id, x.tenant_id, x.booking_id, x.type, x.status into i from public.invoices x where x.id = new.invoice_id;
  if not found or i.booking_id is null or i.type <> 'AR' or not public.kl_tenant(i.tenant_id) then return new; end if;
  v_box := upper(substring(new.particulars from '([A-Za-z]{4}\s?[0-9]{6}\s?[0-9])'));
  if v_box is null then return new; end if;
  v_box := regexp_replace(v_box, '\s', '', 'g');
  update public.dnd_billing d set invoice_id = i.id, status = 'invoiced'
   where d.booking_id = i.booking_id and d.status = 'draft' and d.invoice_id is null
     and d.container_id in (select c.id from public.containers c where upper(regexp_replace(c.container_no, '\s', '', 'g')) = v_box);
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.kl_link_mnr_line()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i record; v_no text;
begin
  if new.particulars is null or new.particulars not ilike 'M&R MR-%' then return new; end if;
  select x.id, x.tenant_id, x.booking_id, x.type into i from public.invoices x where x.id = new.invoice_id;
  if not found or i.booking_id is null or i.type <> 'AR' or not public.kl_tenant(i.tenant_id) then return new; end if;
  v_no := upper(substring(new.particulars from '(MR-[0-9]+)'));
  update public.mnr_estimates set recovery_invoice_id = i.id
   where tenant_id = i.tenant_id and job_no = v_no and returned_on_booking_id = i.booking_id and stage = 'to_recover' and recovery_invoice_id is null;
  return new;
end $function$;
drop function if exists public.kl_invoice_booking(uuid);

CREATE OR REPLACE FUNCTION public.assign_ff_ref() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
declare v_fy text := public.fy_code(); v_ref text; n int; v_pre text;
begin
  if new.parent_id is not null then return new; end if;
  select coalesce(nullif(trim(cs.ff_booking_series), ''), case when t.name ilike 'rks%' then 'RKSF' else 'KLF' end)
    into v_pre from public.tenants t left join public.company_settings cs on cs.tenant_id = t.id where t.id = new.tenant_id;
  if v_pre is null then return new; end if;
  if tg_op = 'UPDATE' then
    if new.ref is distinct from old.ref and old.ref ~ ('^' || v_pre || '\d{10}$') then raise exception 'A booking number never changes.' using errcode = 'restrict_violation'; end if;
    return new;
  end if;
  loop
    n := public.next_document_number('ff_shipment', v_fy);
    v_ref := v_pre || v_fy || lpad(n::text, 6, '0');
    exit when not exists (select 1 from public.ff_shipments where tenant_id = new.tenant_id and ref = v_ref);
  end loop;
  new.ref := v_ref;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.auto_credit_hold_before() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
declare cp record;
begin
  if coalesce(new.is_test, false) then return new; end if;
  if tg_table_name = 'ff_shipments' then
    if coalesce(new.credit_hold, false) then return new; end if;
  end if;
  select * into cp from public.credit_position(public.try_uuid(new.booking_party_id::text), new.tenant_id);
  if not coalesce(cp.over_limit, false) then return new; end if;
  if tg_table_name = 'bookings' then new.workflow_status := 'Hold';
  else new.credit_hold := true; new.workflow_status := 'On Hold'; end if;
  perform set_config('app.credit_hold_new', new.id::text, true);
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.unpaid_release_invoices(p_booking uuid, p_ff uuid)
 RETURNS TABLE(id uuid, erp_ref text, zoho_invoice_number text, total numeric, currency text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select i.id, i.erp_ref, i.zoho_invoice_number, i.grand_total, i.currency from public.invoices i
   where i.tenant_id = public.auth_tenant_id() and i.made_in_erp and i.type = 'AR' and i.doc_kind = 'Tax Invoice'
     and coalesce(i.status, '') not in ('Cancelled', 'Paid') and i.paid_at is null and coalesce(i.zoho_status, '') <> 'Paid'
     and ((p_booking is not null and i.booking_id = p_booking) or (p_ff is not null and i.ff_shipment_id = p_ff))
$function$;

CREATE OR REPLACE FUNCTION public.release_blocked_reason(p_booking uuid, p_ff uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n integer;
begin
  if exists (select 1 from public.release_overrides o where o.tenant_id = public.auth_tenant_id()
              and ((p_booking is not null and o.booking_id = p_booking) or (p_ff is not null and o.ff_shipment_id = p_ff))) then
    return null;
  end if;
  select count(*) into n from public.unpaid_release_invoices(p_booking, p_ff);
  if n > 0 then return n || ' invoice(s) are not paid in Zoho yet. Documents and the Delivery Order are released after payment; only an Admin can override, with a reason.'; end if;
  return null;
end $function$;

alter table public.ff_shipments drop constraint if exists ff_shipments_free_days_chk;
alter table public.ff_shipments drop constraint if exists ff_shipments_nvocc_booking_uq;
alter table public.ff_shipments drop constraint if exists ff_shipments_nvocc_booking_fk;
drop index if exists public.ff_shipments_nvocc_idx;
alter table public.ff_shipments drop column if exists free_days_dest;
alter table public.ff_shipments drop column if exists free_days_origin;
alter table public.ff_shipments drop column if exists principal;
alter table public.ff_shipments drop column if exists nvocc_booking_id;
alter table public.ff_shipments drop column if exists nvocc;
