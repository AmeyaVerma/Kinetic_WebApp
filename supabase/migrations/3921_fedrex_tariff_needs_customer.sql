-- A second run stops here and changes nothing; 3921_undo.sql opens it again. Run as one transaction.
do $once$ begin
  if exists (select 1 from public._functions_before where migration = 3921 and signature = '(done)') then raise exception '3921 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 3920) then raise exception 'Run 3920 first. Nothing was changed.'; end if;
end $once$;
set local lock_timeout = '5s';
-- 3921 (Ameya, 31 Dec 2026: "ALL CUSTOMER TARRIFS should be linked to a customer when made"). Fedrex only (cfs_tariffs).
-- 1. A customer tariff cannot be made without a customer, nor have its customer taken off. The storage tables for every customer (standard_for) keep no customer, as before.
--    The app's own forms already ask for the customer; the four tariffs without one came from the quotation import of 10 Dec (scripts/fedrex-import.mjs, fixed on this branch).
--    "New version" of a tariff still without a customer now stops with this message; "Edit rates" is not touched.
-- 2. cfs_link_tariff: an unlinked tariff (every version of it) is given its customer from the app. Refused when that customer already has a running tariff for the same CFS.
-- No row is changed by this file. Linking the four is in 3921_links.sql, once the customers are picked.

create function public.cfs_tariff_needs_customer() returns trigger language plpgsql set search_path to 'public' as $f$
begin
  if new.standard_for is null and new.customer_id is null and (tg_op = 'INSERT' or old.customer_id is not null or old.standard_for is not null) then
    raise exception 'A customer tariff needs a customer. Pick the customer first.' using errcode = 'check_violation';
  end if;
  return new;
end $f$;
create trigger cfs_tariffs_needs_customer before insert or update of customer_id, standard_for on public.cfs_tariffs for each row execute function public.cfs_tariff_needs_customer();

create function public.cfs_link_tariff(p_tariff uuid, p_customer uuid) returns int language plpgsql security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); o public.cfs_tariffs; c public.cfs_customers; n int;
begin
  if not coalesce(public.cfs_ok(t, 'cfs.tariffs.use'), false) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  select * into o from public.cfs_tariffs where id = p_tariff and tenant_id = t;
  if not found then raise exception 'Tariff not found.'; end if;
  if o.standard_for is not null then raise exception 'A storage table for every customer has no customer.'; end if;
  if o.customer_id is not null then raise exception 'This tariff already has a customer.'; end if;
  select * into c from public.cfs_customers where id = p_customer and tenant_id = t;
  if not found or c.merged_into is not null then raise exception 'Customer not found.'; end if;
  if exists (select 1 from public.cfs_tariffs x where x.tenant_id = t and x.customer_id = c.id and x.partner_code = o.partner_code and x.status = 'active' and x.source is distinct from 'Not saved') then
    raise exception '% already has a % tariff. Open it and press Edit rates, or pick another customer.', c.name, o.partner_code;
  end if;
  -- every version of this tariff: same CFS, same name, no customer
  update public.cfs_tariffs set customer_id = c.id
   where tenant_id = t and partner_code = o.partner_code and customer_id is null and standard_for is null and lower(customer_name) = lower(o.customer_name);
  get diagnostics n = row_count;
  return n;
end $f$;
revoke all on function public.cfs_link_tariff(uuid, uuid) from public, anon; grant execute on function public.cfs_link_tariff(uuid, uuid) to authenticated;
revoke all on function public.cfs_tariff_needs_customer() from public, anon, authenticated;

insert into public._functions_before (migration, signature, body) values (3921, '(done)', 'select 1');
notify pgrst, 'reload schema';
