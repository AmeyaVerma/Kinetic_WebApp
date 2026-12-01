-- 0193 (corrects 0192: text[] || text needs array_append) Spec v3 A17: pre-push checks. Saving a draft in Zoho is blocked with a list of what is missing:
-- the bill-to GSTIN and state, a SAC on every line, a tax rate on every line, and a booking reference.
-- (The one-push-per-invoice rule, the "search Zoho first so a retry never duplicates" step and the Tax-Invoice-only rule were already in place.)
create or replace function public.zoho_begin_push(p_id uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare inv public.invoices%rowtype; lnk public.party_zoho_links%rowtype; v_lines jsonb; v_missing text[] := '{}'; v_bad int;
begin
  if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Finance or an Admin can save a draft in Zoho.' using errcode = 'insufficient_privilege'; end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if inv.zoho_invoice_id is not null then raise exception 'This invoice is already in Zoho (%).', coalesce(inv.zoho_invoice_number, inv.zoho_invoice_id) using errcode = 'restrict_violation'; end if;
  if not (inv.doc_kind = 'Tax Invoice' and inv.type = 'AR' and inv.locked_at is not null) and inv.zoho_exception_at is null then
    raise exception 'Create the Tax Invoice first. An Admin can allow a Zoho draft before it, with a reason.' using errcode = 'restrict_violation';
  end if;
  if inv.doc_kind = 'Proforma' then raise exception 'A proforma is never sent to Zoho.' using errcode = 'restrict_violation'; end if;
  select * into lnk from public.party_zoho_links where tenant_id = inv.tenant_id and party_id = inv.party_id;
  if not found then v_missing := array_append(v_missing, 'the customer is not linked to its Zoho contact'); end if;
  if inv.tax_treatment <> 'ZERO_RATED_LUT' and coalesce(trim(inv.party_gstin), '') = '' then v_missing := array_append(v_missing, 'the customer GSTIN'); end if;
  if inv.tax_treatment <> 'ZERO_RATED_LUT' and coalesce(trim(inv.party_state), '') = '' then v_missing := array_append(v_missing, 'the customer state'); end if;
  select count(*) into v_bad from public.invoice_lines l where l.invoice_id = inv.id and coalesce(trim(l.sac_code), '') = '';
  if v_bad > 0 then v_missing := array_append(v_missing, v_bad::text || ' line(s) without a SAC'); end if;
  select count(*) into v_bad from public.invoice_lines l where l.invoice_id = inv.id and l.gst_rate is null;
  if v_bad > 0 then v_missing := array_append(v_missing, v_bad::text || ' line(s) without a tax rate'); end if;
  if inv.booking_id is null and inv.ff_shipment_id is null then v_missing := array_append(v_missing, 'the booking reference'); end if;
  if array_length(v_missing, 1) > 0 then
    raise exception 'Cannot save in Zoho yet. Missing: %.', array_to_string(v_missing, '; ') using errcode = 'restrict_violation';
  end if;
  select coalesce(jsonb_agg(to_jsonb(l) order by l.line_no), '[]'::jsonb) into v_lines from public.invoice_lines l where l.invoice_id = inv.id;
  perform set_config('app.zoho_fn', '1', true);
  update public.invoices set zoho_push_attempt = now(), zoho_push_attempts = zoho_push_attempts + 1 where id = inv.id;
  perform set_config('app.zoho_fn', '', true);
  return jsonb_build_object('invoice', to_jsonb(inv), 'lines', v_lines, 'zoho_contact_id', lnk.zoho_contact_id,
                            'search_first', inv.zoho_push_attempt is not null, 'exception', inv.zoho_exception_at is not null);
end $fn$;
revoke all on function public.zoho_begin_push(uuid) from public, anon;
grant execute on function public.zoho_begin_push(uuid) to authenticated;
