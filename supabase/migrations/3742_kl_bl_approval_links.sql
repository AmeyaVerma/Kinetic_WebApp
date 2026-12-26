-- A second run stops here and changes nothing; 3742_undo.sql opens it again. Run as one transaction, after 3741.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3742 and signature = '(done)') then raise exception '3742 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
/* U1: every alert about a Kinetic BL that waits for a yes opens that BL on the BL approvals screen: the bell, the phone alert, the daily alerts and the morning summary. One rule for the address, _kl_approval_link; while the
   switch bl_approval_screen is off, and for every other kind of request and company, it is the address of before. Bodies of before are kept for the undo. */
create or replace function public._kl_approval_link(p_tenant uuid, p_type text, p_id uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select case when p_type = 'bl_draft_to_real' and public.kl_tenant(p_tenant) and public.feature_on(p_tenant, 'bl_approval_screen') then '/bl-approvals?open=' || p_id else '/approvals' end $$;
revoke all on function public._kl_approval_link(uuid, text, uuid) from public, anon, authenticated;
do $p$
declare r record; f regprocedure; v text;
begin
  for r in select * from (values
      ('tg_notify_approval', $a$' · asked by ' || coalesce(new.requested_by, 'someone'), '/approvals')$a$, $b$' · asked by ' || coalesce(new.requested_by, 'someone'), public._kl_approval_link(new.tenant_id, new.entity_type, new.id))$b$, true),
      ('tg_notify_approval', $a$then ' · ' || new.reject_reason else '' end, '/approvals')$a$, $b$then ' · ' || new.reject_reason else '' end, public._kl_approval_link(new.tenant_id, new.entity_type, new.id))$b$, false),
      ('_kl_push_collect', $a$'Open the app to decide', '/approvals', 'Queued'$a$, $b$'Open the app to decide', public._kl_approval_link(p_ten, a.entity_type, a.id), 'Queued'$b$, true),
      ('rks_alerts', $a$else '/home' end else '/approvals' end, 'ap-' || a.id$a$, $b$else '/home' end else public._kl_approval_link(a.tenant_id, a.entity_type, a.id) end, 'ap-' || a.id$b$, true),
      ('_kl_mng_admin', $a$else '' end, 'Your turn', 'red', true, 91, '/approvals'$a$, $b$else '' end, 'Your turn', 'red', true, 91, public._kl_approval_link(p_tenant, a.entity_type, a.id)$b$, true)) x(fn, a, b, first) loop
    select p.oid::regprocedure into strict f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = r.fn;
    v := pg_get_functiondef(f);
    if (length(v) - length(replace(v, r.a, ''))) / length(r.a) <> 1 then raise exception '3742: % is not the one expected. Nothing was changed.', r.fn; end if;
    if r.first then insert into public._functions_before (migration, signature, body) values (3742, f::text, v); end if;
    execute replace(v, r.a, r.b);
  end loop;
end $p$;
insert into public._functions_before (migration, signature, body) values (3742, '(done)', 'select 1');
notify pgrst, 'reload schema';
