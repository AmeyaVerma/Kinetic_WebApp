-- 1204 proof: read-only checks after applying 1204_portal_roles.sql.

-- 1. No login is left as Booker; the roles in use.
select portal_role, kind, count(*) from public.portal_accounts group by 1, 2 order by 1, 2;   -- expect no Booker rows

-- 2. The new role checks are on both tables.
select conrelid::regclass, conname, pg_get_constraintdef(oid) from pg_constraint
 where conname in ('portal_accounts_portal_role_check', 'portal_login_requests_portal_role_check',
                   'portal_accounts_gate_moves_agent', 'portal_login_requests_gate_moves_agent');

-- 3. The role rule is not open to anon.
select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon_can
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('portal_role', 'portal_role_can', 'portal_role_require');   -- expect false

-- 4. The copied functions carry the check.
select p.proname, position('portal_role_require' in p.prosrc) > 0 as checks_role
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('kl_portal_request', 'kl_portal_request_booking', 'kl_agent_answer_line', 'kl_agent_dispute_note');
-- expect true on all four

-- 5. Manual on a Supabase branch:
--    Accounts login (RKS customer): rks_portal_report_payment works; rks_portal_decide_hbl_draft -> "cannot answer HBL drafts"
--    Operations login (Kinetic customer): kl_portal_request_booking works; kl_portal_request('payment_proof', ...) -> refused
--    Gate moves login (Kinetic agent): kl_agent_report_gate_move works; kl_agent_answer_line -> refused; portal_new_thread -> refused
--    Viewer: every write refused; reads unchanged
