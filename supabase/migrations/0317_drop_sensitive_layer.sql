-- 0317  KP7 step 5b: the "sensitive items" layer is gone. It was empty (sensitive_grants and sensitive_role_defaults had 0 rows) and, with every company on ticks, has_sensitive(x) only ever meant "the person is an Admin".
-- (1) Every policy and function that asked has_sensitive(...) now asks "is Admin" directly (public.auth_role() = 'admin'): the same answer for every login.
-- (2) The sensitive functions (has_sensitive, sensitive_effective, sensitive_items, my_sensitive, person_sensitive, role_sensitive, set/clear_sensitive_*) and the tables sensitive_grants and sensitive_role_defaults are dropped.
-- set_company_access no longer clears sensitive_grants.
do $mig$
declare r record; q text; w text; s text; d text; n int := 0;
  pat constant text := '(public\.)?has_sensitive\(\s*''[a-z_]+''(::text)?(\s*,\s*(true|false))?\s*\)';
  rep constant text := '(public.auth_role() = ''admin'')';
begin
  for r in select p.polname, ns.nspname, c.relname, pg_get_expr(p.polqual, p.polrelid) q, pg_get_expr(p.polwithcheck, p.polrelid) w
           from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace ns on ns.oid = c.relnamespace
           where pg_get_expr(p.polqual, p.polrelid) ~ 'has_sensitive' or pg_get_expr(p.polwithcheck, p.polrelid) ~ 'has_sensitive' loop
    q := regexp_replace(r.q, pat, rep, 'g'); w := regexp_replace(r.w, pat, rep, 'g');
    if q ~ 'has_sensitive\(' or w ~ 'has_sensitive\(' then raise exception 'policy % on %: unexpected has_sensitive form', r.polname, r.relname; end if;
    s := format('alter policy %I on %I.%I', r.polname, r.nspname, r.relname);
    if q is not null then s := s || ' using (' || q || ')'; end if;
    if w is not null then s := s || ' with check (' || w || ')'; end if;
    execute s; n := n + 1;
  end loop;
  for r in select p.oid, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
           and p.proname not in ('has_sensitive', 'sensitive_effective', 'sensitive_items', 'my_sensitive', 'person_sensitive', 'role_sensitive', 'set_sensitive_access', 'clear_sensitive_access', 'set_sensitive_role_default', 'clear_sensitive_role_default')
           and pg_get_functiondef(p.oid) ~ 'has_sensitive' loop
    d := regexp_replace(pg_get_functiondef(r.oid), pat, rep, 'g');
    if d ~ 'has_sensitive\(' then raise exception 'function %: unexpected has_sensitive form', r.proname; end if;
    execute d; n := n + 1;
  end loop;
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'set_company_access';
  if position('delete from public.sensitive_grants where user_id = p_user and tenant_id = p_tenant;' in d) = 0 then raise exception 'set_company_access text not found'; end if;
  execute replace(d, 'delete from public.sensitive_grants where user_id = p_user and tenant_id = p_tenant;', '');
  raise notice 'rewrote % policies and functions', n;
end $mig$;

drop function public.my_sensitive();
drop function public.person_sensitive(uuid);
drop function public.role_sensitive(text);
drop function public.set_sensitive_access(uuid, text, boolean, boolean);
drop function public.clear_sensitive_access(uuid, text);
drop function public.set_sensitive_role_default(text, text, boolean, boolean);
drop function public.clear_sensitive_role_default(text, text);
drop function public.has_sensitive(text, boolean);
drop function public.sensitive_effective(uuid, uuid, text, text, boolean);
drop function public.sensitive_items();
drop table public.sensitive_grants;
drop table public.sensitive_role_defaults;
