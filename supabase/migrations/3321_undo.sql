-- Undo 3321
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.release_blocked_reason(uuid,uuid)', $b$  if p_ff is not null and public.is_rks_tenant(public.auth_tenant_id()) then -- 3321: one rule, the Lifecycle's; an Admin's release there ends it
    if public._ff_tick_date(p_ff, 'imp_do_release_cha') is not null or not exists (select 1 from public.ff_shipments f where f.id = p_ff and f.tenant_id = public.auth_tenant_id() and f.booking_type = 'Import') then return null; end if;
    return nullif(public._rks_do_block_reason(p_ff), '');
  end if;
  if exists (select 1 from public.release_overrides o$b$, $a$  if exists (select 1 from public.release_overrides o$a$],
    array['public.tick_ff_step(uuid,uuid,date,text)', $b$      -- 3321: on RKS the issued invoice has to be of this step's own kind (freight or local)
      if v_inv and public.is_rks_tenant(s.tenant_id) and public._cust_step_kind(st.code) is not null then
        v_inv := exists (select 1 from public.invoices i where i.ff_shipment_id = p_ff and i.tenant_id = s.tenant_id and i.doc_kind = 'Tax Invoice' and i.locked_at is not null and i.deleted_at is null
                           and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and public._cust_step_kind(st.code) = any (public._rks_invoice_kinds(i.id)));
      end if;
      if st.name ilike '%invoice raised%' and not v_inv and$b$, $a$      if st.name ilike '%invoice raised%' and not v_inv and$a$],
    array['public.override_release(uuid,uuid,text)', $b$  if p_ff is not null and public.is_rks_tenant(public.auth_tenant_id()) then -- 3321: one place to release
    raise exception 'Release the DO on the booking''s Lifecycle, step "DO release to CHA", with your reason.' using errcode = 'restrict_violation';
  end if;
  if (p_booking is null) = (p_ff is null) then$b$, $a$  if (p_booking is null) = (p_ff is null) then$a$],
    array['public.ff_do_payment_guard()', $b$The DO goes to the CHA once the freight and local invoices are made and paid; an Admin can release it with a reason.$b$, $a$The DO goes to the CHA once the booking is paid; an Admin can release it with a reason.$a$],
    array['public.ff_do_payment_guard()', $b$  select code into v_code from public.lifecycle_steps where id = new.step_id;
  if v_code is distinct from 'imp_do_release_cha' then return new; end if;
  if new.skipped then -- 3321
    if public._rks_tenant(new.tenant_id) and not public.is_admin() then raise exception 'Only an Admin can mark the DO release as not applicable.' using errcode = 'insufficient_privilege'; end if;
    return new;
  end if;
$b$, $a$  if new.skipped then return new; end if;
  select code into v_code from public.lifecycle_steps where id = new.step_id;
  if v_code is distinct from 'imp_do_release_cha' then return new; end if;
$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception 'undo 3321: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
drop function if exists public.rks_do_credit_yes(uuid, text);
-- put the old rule back before its helpers go
CREATE OR REPLACE FUNCTION public._rks_do_block_reason(p_ff uuid) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
declare v_t uuid; v_n integer; v_open text;
begin
  select f.tenant_id into v_t from public.ff_shipments f where f.id = p_ff;
  if v_t is null or not public._rks_tenant(v_t) then return ''; end if;
  with inv as (
    select coalesce(i.erp_ref, i.invoice_no, 'an invoice') as ref, i.invoice_date,
           (coalesce(i.status, '') = 'Paid' or coalesce(i.zoho_status, '') = 'Paid'
             or (coalesce(i.grand_total, i.total_inr, 0) + public._note_adjust(i.id) - public._invoice_settled(i.id) <= 0.005
                 and not public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id))) as paid
      from public.invoices i
     where i.tenant_id = v_t and i.ff_shipment_id = p_ff and i.type = 'AR' and i.deleted_at is null
       and ((i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft'))
         or (i.doc_kind = 'Proforma' and i.made_in_erp and coalesce(i.status, '') not in ('Cancelled', 'Void'))))
  select count(*), string_agg(ref, ', ' order by invoice_date, ref) filter (where not paid) into v_n, v_open from inv;
  if v_n = 0 then return 'No invoice is raised on this booking yet.'; end if;
  if v_open is not null then return 'Payment is still pending on ' || v_open || '.'; end if;
  return '';
end $function$;
drop function if exists public._rks_do_credits_waiting(uuid);
drop function if exists public._rks_sales_missing(uuid);
drop function if exists public._rks_invoice_kinds(uuid);
-- the table do_credit_yes stays, so no Admin's yes is lost (nothing reads it any more)
