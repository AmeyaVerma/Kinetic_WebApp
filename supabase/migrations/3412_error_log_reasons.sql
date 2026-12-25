-- 3412 (F197): the error log can hold a step the ERP refused ("No invoice has been issued for this booking yet"), with the message the person saw, and an
-- Admin sees the refusals that came back three times or more. These are answers of the system, not records that look wrong.
insert into public._functions_before (migration, signature, body) select 3412, 'public.tg_notify_error()', pg_get_functiondef('public.tg_notify_error()'::regprocedure) on conflict do nothing;

alter table public.client_errors drop constraint if exists client_errors_kind_check;
alter table public.client_errors add constraint client_errors_kind_check check (kind = any (array['error', 'unhandled_rejection', 'request_failed', 'refused']));

-- a refusal is no page error: it never rings the Admins' bell
do $x$ declare d text := pg_get_functiondef('public.tg_notify_error()'::regprocedure); o text := 'if new.tenant_id is null or not public.ff_rules_tenant(new.tenant_id)'; begin
  if (length(d) - length(replace(d, o, ''))) / length(o) <> 1 then raise exception '3412: tg_notify_error is not as expected'; end if;
  execute replace(d, o, 'if new.kind = ''refused'' or new.tenant_id is null or not public.ff_rules_tenant(new.tenant_id)');
end $x$;

-- The same refusal for the same step, three times or more in the last 14 days. Numbers in the message are ignored when counting ("2 containers", "3 containers").
create or replace function public.repeated_refusals(p_days integer default 14)
 returns table(message text, times bigint, people text, last_at timestamptz, page text) language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.acc_gate('settings.error_log.view', public.is_admin()) then raise exception 'Only an Admin can see the error log.' using errcode = 'insufficient_privilege'; end if;
  return query
  select (array_agg(coalesce(e.detail, e.message) order by e.created_at desc))[1], count(*), string_agg(distinct coalesce(p.name, 'Unknown'), ', '), max(e.created_at), (array_agg(e.url order by e.created_at desc))[1]
    from public.client_errors e left join public.profiles p on p.id = e.user_id
   where e.tenant_id = public.auth_tenant_id() and e.kind = 'refused' and e.created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 14), 1), 90))
   group by e.message, regexp_replace(coalesce(e.detail, ''), '\d+', '#', 'g') having count(*) >= 3
   order by max(e.created_at) desc limit 50;
end $$;
revoke all on function public.repeated_refusals(integer) from public, anon;
grant execute on function public.repeated_refusals(integer) to authenticated;
