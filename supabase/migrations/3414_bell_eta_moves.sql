-- 3414 (F202): the bell list looked for changed ETAs by unpacking every booking line of the history, old empty ones too (0.4 seconds with 13,000 lines
-- in memory, several seconds when they had to come from disk). An index for just these lines exists since long, but the planner cannot tell how few they
-- are, so it read the whole table. The helper below makes it use that index. The list itself is the same.
insert into public._functions_before (migration, signature, body) select 3414, 'public.rks_alerts()', pg_get_functiondef('public.rks_alerts()'::regprocedure) on conflict do nothing;

create or replace function public._eta_moves(p_tenant uuid, p_since timestamptz) returns setof public.audit_log
 language sql stable security definer set search_path to 'public' set enable_seqscan to 'off' as $$
  select l.* from public.audit_log l where l.tenant_id = p_tenant and l.table_name = 'ff_shipments' and l.action = 'UPDATE' and l.changed_at > p_since
     and (l.old_data ->> 'eta') is distinct from (l.new_data ->> 'eta') and (l.old_data ->> 'eta') is not null
$$;
revoke all on function public._eta_moves(uuid, timestamptz) from public, anon, authenticated;

do $x$ declare d text := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  o text := $a$from (select l.* from public.audit_log l where l.tenant_id = v_ten and l.table_name = 'ff_shipments' and l.action = 'UPDATE' and l.changed_at > now() - interval '3 days'
              and (l.old_data ->> 'eta') is distinct from (l.new_data ->> 'eta') and (l.old_data ->> 'eta') is not null offset 0) a$a$; begin
  if (length(d) - length(replace(d, o, ''))) / length(o) <> 1 then raise exception '3414: rks_alerts is not as expected'; end if;
  execute replace(d, o, $a$from public._eta_moves(v_ten, now() - interval '3 days') a$a$);
end $x$;
