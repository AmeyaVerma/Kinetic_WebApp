-- 3343 (F65): "Delivered but no invoice raised" and "Not ready to invoice" are worked out on all invoices, not on the ones the reader may open
-- (Dhananjay can open none, so four paid bookings were shown to him as never invoiced). On RKS they show only to people who make invoices.
insert into public._functions_before (migration, signature, body) select 3343, 'public.rks_warnings()', pg_get_functiondef('public.rks_warnings()'::regprocedure) on conflict do nothing;

-- does this booking of the reader's company have an invoice? Yes or no only.
create or replace function public.ff_has_invoice(p_ff uuid) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select public.can_read_ff() and exists (select 1 from public.invoices i where i.ff_shipment_id = p_ff and i.tenant_id = public.auth_tenant_id() and i.deleted_at is null)
$function$;
revoke all on function public.ff_has_invoice(uuid) from public, anon;
grant execute on function public.ff_has_invoice(uuid) to authenticated;

do $x$
declare e text[]; d text; g text := '(not public.is_rks_tenant(public.auth_tenant_id()) or public.can(''acc.invoice.create.use''))';
begin
  foreach e slice 1 in array array[
    array[$a$s.code in ('imp_cfs_out', 'imp_empty_drop', 'exp_empty_return'))
     and not exists (select 1 from public.invoices i where i.ff_shipment_id = b.id and i.deleted_at is null)$a$, $b$s.code in ('imp_cfs_out', 'imp_empty_drop', 'exp_empty_return'))
     and $b$ || g || $b$ and not public.ff_has_invoice(b.id)$b$],
    array[$a$   where e.stage_no >= 1 and not r.ready
     and not exists (select 1 from public.invoices i where i.ff_shipment_id = b.id and i.deleted_at is null)$a$, $b$   where e.stage_no >= 1 and not r.ready
     and $b$ || g || $b$ and not public.ff_has_invoice(b.id)$b$]
  ] loop
    d := pg_get_functiondef('public.rks_warnings()'::regprocedure);
    if length(d) - length(replace(d, e[1], '')) <> length(e[1]) then raise exception '3343: rks_warnings is not as expected near: %', left(e[1], 60); end if;
    execute replace(d, e[1], e[2]);
  end loop;
end $x$;
