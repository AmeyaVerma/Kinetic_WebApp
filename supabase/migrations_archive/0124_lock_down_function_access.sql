-- Function access, tightened (found by the database security advisor).
--
-- 1. Every SECURITY DEFINER function in public was executable by anyone not
--    signed in, because Postgres grants EXECUTE to PUBLIC by default. Each of
--    them refuses an anonymous caller (they check auth.uid(), is_staff() and so
--    on), but a function that should never be called anonymously should not be
--    callable anonymously. EXECUTE is revoked from PUBLIC and anon and granted
--    to signed-in users explicitly. The app calls no function before sign-in.
--
--    Left alone: the helpers row-level security policies call while deciding
--    access (auth_tenant_id, auth_role, is_admin and the like). They return
--    null or false for an anonymous caller and policies need them callable.
--    Trigger functions are skipped: a trigger does not need its caller to hold
--    EXECUTE.
--
-- 2. Four functions had no fixed search_path, so they would resolve names
--    against whatever path the caller had. Pinned to public.

do $$
declare
  r record;
  helpers text[] := array[
    'auth_tenant_id', 'auth_role', 'is_admin', 'is_staff', 'is_approver',
    'can_read_nvocc', 'can_write_nvocc', 'can_write_masters', 'is_member_of_any',
    'portal_kind', 'portal_party_id', 'portal_agent_id', 'portal_can_see_booking',
    'default_tenant_id'
  ];
begin
  for r in
    select p.oid::regprocedure as sig,
           has_function_privilege('authenticated', p.oid, 'execute') as was_open
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.prosecdef
       and p.prokind = 'f'
       and p.prorettype <> 'trigger'::regtype
       and not (p.proname = any (helpers))
  loop
    execute format('revoke execute on function %s from public, anon', r.sig);
    -- Only functions signed-in users could already call stay callable by them.
    -- The internal ones (the notification writers) were locked to the server
    -- earlier and must stay that way.
    if r.was_open then
      execute format('grant execute on function %s to authenticated', r.sig);
    end if;
  end loop;
end
$$;

alter function public.touch_document_fee() set search_path = public;
alter function public.fold_container_numbers(jsonb, text[]) set search_path = public;
alter function public.numbers_in_details(jsonb) set search_path = public;
alter function public.sync_container_numbers() set search_path = public;
