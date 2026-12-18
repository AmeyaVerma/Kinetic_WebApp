-- 0836 (M5, Siddharth 167): days of credit is not for staff.
-- 1. The masked booking read (ff_shipments_read, 0831) also blanks days_of_credit for anyone who cannot see money (staff). Admin unchanged.
-- 2. A staff save never changes days_of_credit: on update the old value is kept, on insert it is 0. No refusal, so no staff save can fail on it
--    (screens that send the whole row back with the blank value keep working). Server jobs (no signed-in user) and Admins are not touched.
-- RKS only; Kinetic and Fedrex unchanged. No column grant is changed (the 0831 lesson: a column block breaks every whole-row read).
create or replace function public.ff_shipments_read()
 returns setof public.ff_shipments
 language sql stable security definer set search_path to 'public' as $function$
  select jsonb_populate_record(s,
           case when public.money_visible(s.tenant_id) then '{}'::jsonb
                else '{"sell_amount":null,"quoted_sell":null,"sales_owner_id":null,"days_of_credit":null}'::jsonb end)
    from public.ff_shipments s
   -- the same test as the row rule "read ff_shipments"
   where s.tenant_id = public.auth_tenant_id()
     and s.deleted_at is null
     and public.acc_gate_any(array['bookings.list.view','rb.overview.view','rb.shipment.view','tracker.page.view',
           'detention.page.view','acc.invoices.view','rb.invoicing.view','agents.profile.view','agents.reports.view',
           'cust.shipments.view','cust.profile.view','dsr.import.view','dsr.export.view','dsr.sheets.view'],
           public.can_read_ff())
$function$;

create or replace function public.guard_credit_days_admin() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or coalesce(public.auth_role(), '') = 'admin' or not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'UPDATE' then new.days_of_credit := old.days_of_credit;
  else new.days_of_credit := 0;
  end if;
  return new;
end $$;
revoke all on function public.guard_credit_days_admin() from public, anon, authenticated;

drop trigger if exists a0_guard_credit_days_admin on public.ff_shipments;
create trigger a0_guard_credit_days_admin before insert or update of days_of_credit on public.ff_shipments
  for each row execute function public.guard_credit_days_admin();
