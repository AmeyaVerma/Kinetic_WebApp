-- Found while building the Phase 1 role test: invoices and invoice_lines were
-- writable by every staff role (policy used is_staff_writer()), while the role
-- matrix gives Accounts to Admin and Finance only. Writes now follow the matrix.
-- Reads are left as they are and reported as a known gap by the role test.
create or replace function public.can_write_accounts() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','finance')
$$;
revoke all on function public.can_write_accounts() from public, anon;
grant execute on function public.can_write_accounts() to authenticated;

do $$
declare r record; q text; w text; sql text;
begin
  for r in
    select c.relname, pol.polname,
           pg_get_expr(pol.polqual, pol.polrelid) q,
           pg_get_expr(pol.polwithcheck, pol.polrelid) w
      from pg_policy pol join pg_class c on c.oid = pol.polrelid
     where c.relnamespace = 'public'::regnamespace
       and c.relname in ('invoices','invoice_lines')
       and pol.polcmd in ('*','a','w','d')
  loop
    q := replace(r.q, 'is_staff_writer()', 'can_write_accounts()');
    w := replace(r.w, 'is_staff_writer()', 'can_write_accounts()');
    sql := format('alter policy %I on public.%I', r.polname, r.relname);
    if q is not null then sql := sql || ' using (' || q || ')'; end if;
    if w is not null then sql := sql || ' with check (' || w || ')'; end if;
    execute sql;
  end loop;
end $$;
