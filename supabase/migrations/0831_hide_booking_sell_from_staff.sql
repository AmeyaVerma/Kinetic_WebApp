-- 0831 — #163: sell, quoted sell and sales owner no longer reach staff through the database.
--
-- Before: any signed-in staff login could read ff_shipments.sell_amount, quoted_sell and
-- sales_owner_id straight from the table (the screens hid them, the database did not).
--
-- After:
--   1. Nobody reads those three columns from the table directly (column grants). Every other
--      column stays readable exactly as before (same row rule "read ff_shipments").
--   2. The app reads the booking list through ff_shipments_read(): the same rows the row rule
--      allows, with the three columns blank unless the reader is that company's Admin
--      (money_visible). New columns added later come through it automatically.
--   3. Admin screens that need one booking's money use ff_booking_money(ids[]).
--   4. tracker_view shows the sales owner only to Admin.
--   5. An event trigger grants SELECT on any NEW ff_shipments column, so a later migration that
--      adds a column does not break reads. The three hidden columns are never granted.
-- Writes are unchanged: staff can still save a booking (insert/update privileges untouched).
-- All the database functions that read sell are SECURITY DEFINER and keep working.
-- Kinetic's own bookings table (NVOCC) is not touched.

-- 2. masked read of the booking list ------------------------------------------------------
create or replace function public.ff_shipments_read()
returns setof public.ff_shipments
language sql stable security definer set search_path = public
as $$
  select jsonb_populate_record(s,
           case when public.money_visible(s.tenant_id) then '{}'::jsonb
                else '{"sell_amount":null,"quoted_sell":null,"sales_owner_id":null}'::jsonb end)
    from public.ff_shipments s
   -- the same test as the row rule "read ff_shipments"
   where s.tenant_id = public.auth_tenant_id()
     and s.deleted_at is null
     and public.acc_gate_any(array['bookings.list.view','rb.overview.view','rb.shipment.view','tracker.page.view',
           'detention.page.view','acc.invoices.view','rb.invoicing.view','agents.profile.view','agents.reports.view',
           'cust.shipments.view','cust.profile.view','dsr.import.view','dsr.export.view','dsr.sheets.view'],
           public.can_read_ff())
$$;
revoke all on function public.ff_shipments_read() from public, anon;
grant execute on function public.ff_shipments_read() to authenticated;

-- 3. Admin-only money of given bookings ------------------------------------------------
create or replace function public.ff_booking_money(p_ids uuid[])
returns table (id uuid, sell_amount numeric, quoted_sell numeric, sales_owner_id uuid)
language sql stable security definer set search_path = public
as $$
  select s.id, s.sell_amount, s.quoted_sell, s.sales_owner_id
    from public.ff_shipments s
   where s.id = any(p_ids) and s.tenant_id = public.auth_tenant_id() and public.money_visible(s.tenant_id)
$$;
revoke all on function public.ff_booking_money(uuid[]) from public, anon;
grant execute on function public.ff_booking_money(uuid[]) to authenticated;

-- sales owner of one booking, Admin only (used by tracker_view)
create or replace function public.ff_sales_owner_of(p_id uuid)
returns uuid language sql stable security definer set search_path = public
as $$ select s.sales_owner_id from public.ff_shipments s where s.id = p_id and public.money_visible(s.tenant_id) $$;
revoke all on function public.ff_sales_owner_of(uuid) from public, anon;
grant execute on function public.ff_sales_owner_of(uuid) to authenticated;

-- 4. tracker_view: sales owner through the Admin-only helper (rest of the view unchanged) ---
do $$
declare v text := pg_get_viewdef('public.tracker_view'::regclass); n text;
begin
  n := replace(v, '    f.sales_owner_id,', '    public.ff_sales_owner_of(f.id) AS sales_owner_id,');
  n := replace(n, '(p.id = f.sales_owner_id)', '(p.id = public.ff_sales_owner_of(f.id))');
  if n = v or position('f.sales_owner_id' in n) > 0 then
    raise exception '0831: tracker_view text not as expected, nothing changed';
  end if;
  execute 'create or replace view public.tracker_view with (security_invoker = true) as ' || n;
end $$;

-- 1. column grants on the table ----------------------------------------------------------
revoke select on public.ff_shipments from anon, authenticated;
do $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'ff_shipments'
     and column_name not in ('sell_amount', 'quoted_sell', 'sales_owner_id');
  execute format('grant select (%s) on public.ff_shipments to anon, authenticated', cols);
end $$;

-- 5. new columns stay readable ---------------------------------------------------------
create or replace function public.ff_shipments_grant_new_columns()
returns event_trigger language plpgsql security definer set search_path = public
as $$
declare r record; cols text;
begin
  for r in select * from pg_event_trigger_ddl_commands()
            where command_tag = 'ALTER TABLE' and object_identity = 'public.ff_shipments' loop
    select string_agg(quote_ident(column_name), ', ') into cols
      from information_schema.columns
     where table_schema = 'public' and table_name = 'ff_shipments'
       and column_name not in ('sell_amount', 'quoted_sell', 'sales_owner_id');
    execute format('grant select (%s) on public.ff_shipments to anon, authenticated', cols);
  end loop;
end $$;
drop event trigger if exists ff_shipments_grant_new_columns;
create event trigger ff_shipments_grant_new_columns on ddl_command_end
  when tag in ('ALTER TABLE') execute function public.ff_shipments_grant_new_columns();
