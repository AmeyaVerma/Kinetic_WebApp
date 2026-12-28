-- 4018 (Siddharth, 28 Dec 2026): Chitra and Dhananjay may remove a container from a freight booking, at RKS and Kinetic. Before, only an Admin could (3342, 3560).
-- A new tick, "Remove a container from a booking", held by the two of them; Admins always may. The reason, the "Removed" list and "Put back" stay as they are, and the same people may put back.
-- Moving a container to another booking stays with Admins. A closed booking, a closed month and an approved agent statement still refuse, as before.
-- Undo: 4018_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4018) then raise exception '4018 has already been run. Nothing was changed.'; end if; end $g$;
insert into public.access_catalogue (key, company, page, label, kind, requires, sort)
values ('rb.container.remove.use', 'rks', 'Booking (RKS)', 'Remove a container from a booking: do', 'use', 'rb.container.view', 43);
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select t.id::uuid, u.id::uuid, 'rb.container.remove.use', '4018: Siddharth, remove containers'
  from unnest(array['1aca8f16-a17c-4a99-96a9-a67302d0a430', '346b813c-572d-487a-ba55-e800f04753fd']) t(id), unnest(array['0137b53c-1264-43df-82ca-938a564fc977', '8b16fab2-7df4-442e-adf7-4275c75bc2cd']) u(id);
-- every ready-made set that changes containers holds it too, so that "Reset" does not take it away
update public.access_sets set keys = (select array_agg(distinct k order by k) from unnest(keys || 'rb.container.remove.use'::text) k) where company_kind in ('rks', 'kinetic') and 'rb.container.use' = any (keys);
do $x$ declare r text[]; d text; begin
  foreach r slice 1 in array array[
    ['public._hide_may(text,uuid)', 'when ''container'' then public.is_admin()', 'when ''container'' then public.is_admin() or public.box_rights_rule(p_tenant) and public.can(''rb.container.remove.use'')'],
    ['public.guard_container_remove()', '  raise exception ''Only an Admin can remove a container from a booking.''', '  if tg_op = ''DELETE'' then -- 4018
    if public.can(''rb.container.remove.use'') then return old; end if;
    raise exception ''You do not have access to remove a container. Ask an Admin to tick it for you.'' using errcode = ''insufficient_privilege'';
  end if;
  raise exception ''Only an Admin can move a container to another booking.''']] loop
    d := pg_get_functiondef(r[1]::regprocedure);
    if (length(d) - length(replace(d, r[2], ''))) / length(r[2]) <> 1 then raise exception '4018: % has changed', r[1]; end if;
    insert into public._functions_before (migration, signature, body) values (4018, r[1], d);
    execute replace(d, r[2], r[3]);
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (4018, '(done)', 'select 1');
notify pgrst, 'reload schema';
