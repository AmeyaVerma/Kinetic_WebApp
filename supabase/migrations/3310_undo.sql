drop trigger if exists a0_no_direct_write on public.invoices;
drop trigger if exists a0_no_direct_write on public.invoice_lines;
drop function if exists public.guard_invoice_direct_write();
CREATE OR REPLACE FUNCTION public.next_document_number(p_series text, p_fy_code text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_fy text := case when p_series = 'erp_invoice' then 'ALL' else coalesce(p_fy_code, public.fy_code()) end;
  v_next int;
begin
  if public.auth_tenant_id() is null then
    raise exception 'no tenant in session';
  end if;

  insert into public.document_sequences (tenant_id, series, fy_code, last_value)
  values (public.auth_tenant_id(), p_series, v_fy, 1)
  on conflict (tenant_id, series, fy_code)
    do update set last_value = public.document_sequences.last_value + 1
  returning last_value into v_next;

  return v_next;
end;
$function$;
drop function if exists public._document_number_for_screen(text, text);
grant execute on function public.allocate_invoice_number(text) to authenticated;
drop trigger if exists ab_invoice_number_once on public.invoices;
drop function if exists public.guard_invoice_number_once();
drop index if exists public.invoices_live_number_once;
do $x$
declare d text := pg_get_functiondef('public.guard_erp_invoice()'::regprocedure); s text;
begin
  foreach s in array array['new', 'old'] loop
    d := replace(d, replace(', @.place_of_supply, @.place_of_supply_code, @.party_state, @.due_date, @.lut_number, @.notes, @.remarks, @.terms)', '@', s), ')');
  end loop;
  execute d;
end $x$;
