-- 0246 (RKS). Bug: tg_period_lock crashed on every soa_giveback delete ("record old has no field deleted_at"), because the
-- ff_shipments-only check read old.deleted_at on any table. The check now runs only for ff_shipments. The lock itself is unchanged.
-- Found by the go-live cleanup (0244), 7 Dec 2026; applied with it on Ameya's yes.
create or replace function public.tg_period_lock()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_old date; v_new date; v_tenant uuid;
begin
  if tg_table_name = 'invoices' then
    if tg_op <> 'INSERT' then v_old := coalesce(old.invoice_date, old.created_at::date); v_tenant := old.tenant_id; end if;
    if tg_op <> 'DELETE' then v_new := coalesce(new.invoice_date, new.created_at::date); v_tenant := new.tenant_id; end if;
  elsif tg_table_name = 'ff_shipments' then
    if tg_op <> 'INSERT' and coalesce(old.lc_closed, false) and old.period_unlocked_at is null then v_old := old.created_at::date; v_tenant := old.tenant_id; end if;
    if tg_op = 'UPDATE' and coalesce(new.lc_closed, false) and coalesce(old.lc_closed, false) and old.period_unlocked_at is null then v_new := new.created_at::date; end if;
    if tg_op = 'UPDATE' then
      if old.deleted_at is distinct from new.deleted_at then v_new := null; end if;
    end if;
  elsif tg_table_name = 'soa_giveback' then
    select m.month, m.tenant_id into v_old, v_tenant from public.soa_months m where m.id = case when tg_op = 'INSERT' then new.soa_id else old.soa_id end;
    v_new := v_old;
  end if;
  if (v_old is not null and public.period_is_closed(v_tenant, v_old)) or (v_new is not null and public.period_is_closed(v_tenant, v_new)) then
    raise exception 'This record is dated in a closed period. Ask an Admin to reopen the period first.' using errcode = 'restrict_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $function$;
