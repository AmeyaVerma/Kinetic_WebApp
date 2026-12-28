-- A second run stops here and changes nothing; 3911_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3911 and signature = '(done)') then raise exception '3911 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3911 (Siddharth, 28 Dec 2026): a storage table for a kind of job order (DPD, Non-DPD, En-Block) instead of for one customer. It is used when the customer's own tariff has no storage rate.
--  1. cfs_tariffs.standard_for marks such a table; one running table per CFS and kind; it holds storage only;
--  2. blank free days at CFS IN: the customer's own when they have their own storage; else the table's, or the customer's if their tariff covers that kind of job order and gives more;
--  3. a tariff's storage multiples (ODC, reefer) can be changed on the tariff form.
insert into public._functions_before (migration, signature, body)
select 3911, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.cfs_container_before()', 'public.cfs_save_tariff(uuid, boolean, jsonb, jsonb, jsonb, jsonb)']) x;

alter table public.cfs_tariffs add column standard_for text, add constraint cfs_tariffs_standard_for_check check (standard_for is null or (standard_for in ('DPD', 'Non-DPD', 'Enbloc') and customer_id is null));
create unique index cfs_tariffs_one_standard on public.cfs_tariffs (tenant_id, partner_code, standard_for) where standard_for is not null and status = 'active';

create function public._cfs_free_days(p_jo uuid, p_day date) returns int language plpgsql stable security definer set search_path to 'public' as $f$
declare j public.cfs_job_orders; own public.cfs_tariffs; std public.cfs_tariffs;
begin
  select * into j from public.cfs_job_orders where id = p_jo;
  select f.* into own from public.cfs_tariffs f where f.tenant_id = j.tenant_id and f.partner_code = j.partner_code and coalesce(f.source, '') <> 'Not saved' and f.standard_for is null
     and (f.customer_id = j.customer_id or (f.customer_id is null and f.customer_name = j.customer_name))
   order by (f.start_date <= p_day) desc, case when f.start_date <= p_day then f.start_date end desc, (f.status = 'active') desc, f.version desc limit 1;
  if own.storage_rate is not null or exists (select 1 from public.cfs_tariff_slabs where tariff_id = own.id) or exists (select 1 from public.cfs_tariff_addons where tariff_id = own.id and code = 'storage_per_day' and rate is not null) then return own.free_days; end if;
  select f.* into std from public.cfs_tariffs f where f.tenant_id = j.tenant_id and f.partner_code = j.partner_code and coalesce(f.source, '') <> 'Not saved' and f.standard_for = j.jo_type
   order by (f.start_date <= p_day) desc, case when f.start_date <= p_day then f.start_date end desc, (f.status = 'active') desc, f.version desc limit 1;
  if std.id is null then return own.free_days; end if;
  return greatest(std.free_days, case when exists (select 1 from public.cfs_tariff_lines where tariff_id = own.id and jo_type in (j.jo_type, 'Any')) then own.free_days end);
end $f$;
revoke all on function public._cfs_free_days(uuid, date) from public, anon, authenticated;

do $x$ declare e text[]; d text; begin
  foreach e slice 1 in array array[
    array['public.cfs_container_before()', $a$      select f.free_days into new.free_days from public.cfs_job_orders j join public.cfs_tariffs f on f.tenant_id = j.tenant_id and f.partner_code = j.partner_code and coalesce(f.source, '') <> 'Not saved'
         and (f.customer_id = j.customer_id or (f.customer_id is null and f.customer_name = j.customer_name)) where j.id = new.job_order_id
       order by (f.start_date <= new.cfs_in_date) desc, case when f.start_date <= new.cfs_in_date then f.start_date end desc, (f.status = 'active') desc, f.version desc limit 1;
$a$, $b$      new.free_days := public._cfs_free_days(new.job_order_id, new.cfs_in_date);
$b$],
    array['public.cfs_save_tariff(uuid, boolean, jsonb, jsonb, jsonb, jsonb)', $a$if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then$a$, $b$if o.standard_for is not null and jsonb_array_length(coalesce(p_slabs, '[]')) = 0 then raise exception 'A storage table for a kind of job order needs its day slabs.'; end if;
  if o.standard_for is null and jsonb_array_length(coalesce(p_lines, '[]')) = 0 then$b$],
    array['public.cfs_save_tariff(uuid, boolean, jsonb, jsonb, jsonb, jsonb)', $a$partner_code, name, version, start_date, notes, source) values (t, o.customer_id, o.customer_name, o.partner_code, o.name, o.version + 1, v_start, o.notes, 'New version of v' || o.version)$a$,
      $b$partner_code, name, version, start_date, notes, source, standard_for) values (t, o.customer_id, o.customer_name, o.partner_code, o.name, o.version + 1, v_start, o.notes, 'New version of v' || o.version, o.standard_for)$b$],
    array['public.cfs_save_tariff(uuid, boolean, jsonb, jsonb, jsonb, jsonb)', $a$update public.cfs_tariff_addons a set rate = x.rate from _ta x where a.tariff_id = v_id and (x.code, x.size) is not distinct from (a.code, a.size) and a.rate is distinct from x.rate;$a$,
      $b$update public.cfs_tariff_addons a set rate = x.rate, multiplier = x.multiplier from _ta x where a.tariff_id = v_id and (x.code, x.size) is not distinct from (a.code, a.size) and (a.rate, a.multiplier) is distinct from (x.rate, x.multiplier);$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3911: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (3911, '(done)', 'select 1');
notify pgrst, 'reload schema';
