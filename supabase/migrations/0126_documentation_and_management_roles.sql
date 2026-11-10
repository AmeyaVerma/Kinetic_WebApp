-- REQ-016: two new roles, Documentation and Management.
--
-- Documentation: reads NVOCC, MNR and Freight; writes Master Data, Approvals and
--   the document tables (BLs, CRO, booking documents, document versions); nothing
--   else (cannot edit bookings, invoices, settings or users).
-- Management: reads everything staff can read; writes nothing.
--
-- Roles are plain text, so no enum change. The fence is the SQL helper functions.

create or replace function public.can_read_nvocc() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','ops','finance','sales','mnr','documentation','management')
$$;

create or replace function public.can_read_ff() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','ops','finance','sales','documentation','management')
$$;

create or replace function public.can_read_mnr() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','ops','finance','mnr','documentation','management')
$$;

create or replace function public.can_write_masters() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','ops','sales','documentation')
$$;

-- Read side of "is a staff member". Used by read policies.
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','ops','finance','sales','mnr','hr','documentation','management')
$$;

-- Write side: everyone who could write through is_staff() before, plus
-- Documentation, but never Management.
create or replace function public.is_staff_writer() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','ops','finance','sales','mnr','hr','documentation')
$$;

-- Who may work on documents (BL, CRO, booking documents).
create or replace function public.can_write_documents() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','ops','sales','documentation')
$$;

revoke all on function public.is_staff_writer(), public.can_write_documents() from public, anon;
grant execute on function public.is_staff_writer(), public.can_write_documents() to authenticated;

-- Swap write policies that used is_staff() to is_staff_writer(), and the
-- document-table write policies from can_write_nvocc() to can_write_documents().
-- The expressions are read from the catalog and re-applied with only the
-- function name changed, so nothing else about the rule moves.
do $$
declare
  r record;
  q text; w text; sql text;
begin
  for r in
    select c.relname, pol.polname, pol.polcmd,
           pg_get_expr(pol.polqual, pol.polrelid) q,
           pg_get_expr(pol.polwithcheck, pol.polrelid) w
      from pg_policy pol join pg_class c on c.oid = pol.polrelid
     where c.relnamespace = 'public'::regnamespace
       and pol.polcmd in ('*','a','w','d')
       and (coalesce(pg_get_expr(pol.polqual, pol.polrelid),'') ||
            coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid),'')) like '%is_staff()%'
  loop
    q := replace(r.q, 'is_staff()', 'is_staff_writer()');
    w := replace(r.w, 'is_staff()', 'is_staff_writer()');
    sql := format('alter policy %I on public.%I', r.polname, r.relname);
    if q is not null then sql := sql || ' using (' || q || ')'; end if;
    if w is not null then sql := sql || ' with check (' || w || ')'; end if;
    execute sql;
  end loop;

  for r in
    select c.relname, pol.polname,
           pg_get_expr(pol.polqual, pol.polrelid) q,
           pg_get_expr(pol.polwithcheck, pol.polrelid) w
      from pg_policy pol join pg_class c on c.oid = pol.polrelid
     where c.relname in ('bls','bl_containers','booking_documents','cro_documents','document_versions')
       and c.relnamespace = 'public'::regnamespace
       and (coalesce(pg_get_expr(pol.polqual, pol.polrelid),'') ||
            coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid),'')) like '%can_write_nvocc()%'
  loop
    q := replace(r.q, 'can_write_nvocc()', 'can_write_documents()');
    w := replace(r.w, 'can_write_nvocc()', 'can_write_documents()');
    sql := format('alter policy %I on public.%I', r.polname, r.relname);
    if q is not null then sql := sql || ' using (' || q || ')'; end if;
    if w is not null then sql := sql || ' with check (' || w || ')'; end if;
    execute sql;
  end loop;
end $$;
