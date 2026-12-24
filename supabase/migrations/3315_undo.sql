do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public._push_collect(uuid,uuid,text)', $b$when 'work_assigned' then left(coalesce(x.body, ''), 80) when 'invoice_approval' then 'Open the app to approve or reject' else$b$, $a$when 'work_assigned' then left(coalesce(x.body, ''), 80) else$a$],
    array['public._push_collect(uuid,uuid,text)', $b$x.read_at is null and (x.type = 'invoice_approval' or (not v_only and x.type in ('mention', 'work_assigned', 'work_due_soon', 'work_overdue')))$b$, $a$x.type in ('invoice_approval', 'mention', 'work_assigned', 'work_due_soon', 'work_overdue')$a$],
    array['public._push_collect(uuid,uuid,text)', $b$    from public.rks_alerts() a where not v_only
  on conflict$b$, $a$    from public.rks_alerts() a
  on conflict$a$],
    array['public._push_collect(uuid,uuid,text)', $b$declare n integer := 0; c integer; v_only boolean := coalesce((select (value ->> 'approvals_only')::boolean from public.security_settings where key = 'phone_notifications'), false);$b$, $a$declare n integer := 0; c integer;$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3315 undo: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
drop function if exists public.set_phone_notifications(boolean, boolean, boolean);
create or replace function public.set_phone_notifications(p_on boolean, p_test_only boolean) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change this.' using errcode = 'insufficient_privilege'; end if;
  insert into public.security_settings (key, value, updated_at, updated_by) values ('phone_notifications', jsonb_build_object('on', coalesce(p_on, false), 'test_only', coalesce(p_test_only, true)), now(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  perform public.audit_event('UPDATE', 'security_settings', public.auth_tenant_id(), jsonb_build_object('phone_notifications', jsonb_build_object('on', coalesce(p_on, false), 'test_only', coalesce(p_test_only, true))));
end $$;
revoke all on function public.set_phone_notifications(boolean, boolean) from public, anon;
grant execute on function public.set_phone_notifications(boolean, boolean) to authenticated, service_role;
update public.security_settings set value = value - 'approvals_only' where key = 'phone_notifications';
