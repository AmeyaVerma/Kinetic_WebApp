-- 3315 (audit F146). Phone alerts can be limited to one kind: a proforma waiting for this person. It is prepared here and still sends to test users only;
-- an admin switches it on at go-live (Bell > Phone notifications > untick "Test users only").
update public.security_settings set value = value || '{"approvals_only": true}'::jsonb where key = 'phone_notifications' and not (value ? 'approvals_only');

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public._push_collect(uuid,uuid,text)', $a$declare n integer := 0; c integer;$a$, $b$declare n integer := 0; c integer; v_only boolean := coalesce((select (value ->> 'approvals_only')::boolean from public.security_settings where key = 'phone_notifications'), false);$b$],
    array['public._push_collect(uuid,uuid,text)', $a$    from public.rks_alerts() a
  on conflict$a$, $b$    from public.rks_alerts() a where not v_only
  on conflict$b$],
    array['public._push_collect(uuid,uuid,text)', $a$x.type in ('invoice_approval', 'mention', 'work_assigned', 'work_due_soon', 'work_overdue')$a$, $b$x.read_at is null and (x.type = 'invoice_approval' or (not v_only and x.type in ('mention', 'work_assigned', 'work_due_soon', 'work_overdue')))$b$],
    array['public._push_collect(uuid,uuid,text)', $a$when 'work_assigned' then left(coalesce(x.body, ''), 80) else$a$, $b$when 'work_assigned' then left(coalesce(x.body, ''), 80) when 'invoice_approval' then 'Open the app to approve or reject' else$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3315: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

drop function if exists public.set_phone_notifications(boolean, boolean);
create or replace function public.set_phone_notifications(p_on boolean, p_test_only boolean, p_approvals_only boolean default null) returns void language plpgsql security definer set search_path to 'public' as $$
declare v jsonb; v_was boolean;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change this.' using errcode = 'insufficient_privilege'; end if;
  select coalesce((value ->> 'approvals_only')::boolean, false) into v_was from public.security_settings where key = 'phone_notifications';
  v := jsonb_build_object('on', coalesce(p_on, false), 'test_only', coalesce(p_test_only, true), 'approvals_only', coalesce(p_approvals_only, v_was, true));
  insert into public.security_settings (key, value, updated_at, updated_by) values ('phone_notifications', v, now(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  -- opening it to every kind of alert starts from now: the old ones are not sent all at once
  if coalesce(v_was, false) and not (v ->> 'approvals_only')::boolean then update public.push_subscriptions set baselined_at = null; end if;
  perform public.audit_event('UPDATE', 'security_settings', public.auth_tenant_id(), jsonb_build_object('phone_notifications', v));
end $$;
revoke all on function public.set_phone_notifications(boolean, boolean, boolean) from public, anon;
grant execute on function public.set_phone_notifications(boolean, boolean, boolean) to authenticated;
