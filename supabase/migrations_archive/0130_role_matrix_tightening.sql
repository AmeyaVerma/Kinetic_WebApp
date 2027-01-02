-- Phase 2: make the database follow the V2 p36 role matrix where the Phase 1
-- role test reported gaps.
--   Invoices and invoice lines: readable by Admin, Finance, Management only
--     (staff side; customers still read their own published invoices).
--   Parties, branches, authorised persons, documents: not readable by HR.
-- Containers writes are fixed in 0129.

create or replace function public.can_read_accounts() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','finance','management')
$$;

create or replace function public.can_read_masters() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','ops','finance','sales','mnr','documentation','management')
$$;

revoke all on function public.can_read_accounts(), public.can_read_masters() from public, anon;
grant execute on function public.can_read_accounts(), public.can_read_masters() to authenticated;

do $$
declare
  r record; q text; w text; sql text;
begin
  -- accounts reads
  for r in
    select c.relname, pol.polname, pg_get_expr(pol.polqual, pol.polrelid) q, pg_get_expr(pol.polwithcheck, pol.polrelid) w
      from pg_policy pol join pg_class c on c.oid = pol.polrelid
     where c.relnamespace = 'public'::regnamespace and c.relname in ('invoices','invoice_lines') and pol.polcmd = 'r'
  loop
    q := replace(r.q, 'is_staff()', 'can_read_accounts()');
    sql := format('alter policy %I on public.%I using (%s)', r.polname, r.relname, q);
    execute sql;
  end loop;

  -- master reads: staff policies and the shared-master policies, minus HR
  for r in
    select c.relname, pol.polname, pg_get_expr(pol.polqual, pol.polrelid) q
      from pg_policy pol join pg_class c on c.oid = pol.polrelid
     where c.relnamespace = 'public'::regnamespace
       and c.relname in ('parties','party_branches','party_authorized_persons','party_documents')
       and pol.polcmd = 'r'
       and (pg_get_expr(pol.polqual, pol.polrelid) like '%is_staff()%' or pg_get_expr(pol.polqual, pol.polrelid) like '%is_member_of_any()%')
  loop
    q := replace(r.q, 'is_staff()', 'can_read_masters()');
    q := replace(q, 'is_member_of_any()', '(is_member_of_any() AND can_read_masters())');
    sql := format('alter policy %I on public.%I using (%s)', r.polname, r.relname, q);
    execute sql;
  end loop;
end $$;
