-- 3318 (audit F188). One press puts a ready-made access set on a person, all of it or nothing. The set's list is kept in the app (rksAccessSets.ts); every key goes through
-- set_grant, so its rules hold: Admins only, never yourself or an Admin, no profit or buy, each change in the access log. p_exact also takes away what is not in the set.
create or replace function public.rks_access_set_apply(p_user uuid, p_keys text[], p_exact boolean default false) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); r record; v_add int := 0; v_off int := 0; v_skip text[] := '{}';
begin
  perform public.access_admin_check(p_user);
  if not public.is_rks_tenant(v_t) then raise exception 'These access sets are for RKS.' using errcode = 'restrict_violation'; end if;
  if coalesce(cardinality(p_keys), 0) < 5 or cardinality(p_keys) > 500 then raise exception 'That access set is empty.' using errcode = 'restrict_violation'; end if;
  if p_exact then
    for r in select g.key from public.access_grants g where g.tenant_id = v_t and g.user_id = p_user and g.key <> all (p_keys) loop
      if exists (select 1 from public.access_grants g where g.tenant_id = v_t and g.user_id = p_user and g.key = r.key) then
        if exists (select 1 from public.access_catalogue c where c.key = r.key) then perform public.set_grant(p_user, r.key, false); v_off := v_off + 1; end if;
      end if;
    end loop;
  end if;
  for r in with recursive w as (select c.key, c.requires, 0 d from public.access_catalogue c where c.key = any (p_keys)
              union all select w.key, c.requires, w.d + 1 from w join public.access_catalogue c on c.key = w.requires where w.d < 6)
           select w.key, max(w.d) d from w group by 1 order by 2, 1 loop
    if exists (select 1 from public.access_grants g where g.tenant_id = v_t and g.user_id = p_user and g.key = r.key) then continue; end if;
    if exists (select 1 from public.access_items i where i.key = r.key and i.company_id = v_t and i.admin_only) then v_skip := v_skip || r.key; continue; end if;
    begin perform public.set_grant(p_user, r.key, true); v_add := v_add + 1;
    exception when restrict_violation then v_skip := v_skip || r.key; end;
  end loop;
  return jsonb_build_object('added', v_add, 'removed', v_off, 'left_out', cardinality(v_skip));
end $$;
revoke all on function public.rks_access_set_apply(uuid, text[], boolean) from public, anon;
grant execute on function public.rks_access_set_apply(uuid, text[], boolean) to authenticated;
