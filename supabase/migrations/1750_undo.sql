-- Undo 1750 (Docs missing on the Kinetic NVOCC side). Takes the 1750 block out of create_tax_invoice (exactly the text 1750 put in,
-- so the function comes back byte for byte), puts invoice_docs_missing_many back to its live text of 19 Dec (1530's, read from live),
-- and drops the two NVOCC readers. docs_required and its rows are 1530's and stay.
do $do$
declare v_def text; v_new text;
  v_block text := $b$  -- 1750: Kinetic NVOCC, papers on the company's list, KYC and the TDS letter must be in before the Tax Invoice
  if inv.type = 'AR' and coalesce(inv.doc_kind, 'Proforma') = 'Proforma' and inv.ff_shipment_id is null and inv.booking_id is not null
     and public.kl_tenant(inv.tenant_id) then
    declare v_kdm jsonb := public._kl_docs_missing(inv.booking_id, inv.party_id);
    begin
      if v_kdm is not null and jsonb_array_length(v_kdm -> 'missing') > 0 then
        raise exception 'Missing: %. The proforma stays as it is; the Tax Invoice can be created once these are in.',
          (select string_agg(x, ', ') from jsonb_array_elements_text(v_kdm -> 'missing') x) using errcode = 'restrict_violation';
      end if;
    end;
  end if;
$b$;
begin
  select pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure) into v_def;
  if position('-- 1750:' in v_def) > 0 then
    v_new := replace(v_def, v_block, '');
    if position('-- 1750:' in v_new) > 0 then raise exception '1750 undo: the 1750 block in create_tax_invoice was changed; take it out by hand'; end if;
    execute v_new;
  end if;
end $do$;

-- invoice_docs_missing_many as it was on live on 19 Dec before 1750 (md5 of its definition then: adb54a70bfbad039c0f7212911a14e91)
CREATE OR REPLACE FUNCTION public.invoice_docs_missing_many(p_ids uuid[])
 RETURNS TABLE(invoice_id uuid, ff_shipment_id uuid, missing text[], kyc_note text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with inv as (
    select i.id, i.ff_shipment_id, i.party_id from public.invoices i
     where i.id = any(coalesce(p_ids, '{}')) and i.tenant_id = public.auth_tenant_id() and public.is_staff()
       and i.type = 'AR' and i.doc_kind = 'Proforma' and i.ff_shipment_id is not null and i.deleted_at is null
       and coalesce(i.status, '') not in ('Cancelled', 'Void')
  )
  select inv.id, inv.ff_shipment_id,
         coalesce((select array_agg(x) from jsonb_array_elements_text(m -> 'missing') x), '{}'),
         m ->> 'kyc_note'
    from inv cross join lateral (select public._ff_docs_missing(inv.ff_shipment_id, inv.party_id) as m) z
   where z.m is not null
$function$;

drop function if exists public.kl_docs_missing(uuid, uuid);
drop function if exists public._kl_docs_missing(uuid, uuid);
