-- 2710 (Siddharth, 22 Dec 2026): "make it like any admin can approve". With rks_invoice_approval_rules.admins_may_approve on, any active Admin
-- of the company may approve or reject the step that is waiting, not only the person named for it. The record keeps who actually decided.
-- The "needs your approval" notice still goes to the named person. RKS: on.
-- To switch it off: update public.rks_invoice_approval_rules set admins_may_approve = false, updated_at = now();

alter table public.rks_invoice_approval_rules add column if not exists admins_may_approve boolean not null default false;

/* May the signed-in person decide this step: the person named for it, or (when switched on) any Admin of the company. */
create or replace function public._rks_appr_may_decide(p_tenant uuid, p_step int) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null and (auth.uid() = public._rks_appr_user(p_tenant, p_step)
     or (p_tenant = public.auth_tenant_id() and public.is_admin() and coalesce((select r.admins_may_approve from public._rks_appr_rules(p_tenant) r), false))) $$;
revoke all on function public._rks_appr_may_decide(uuid, int) from public, anon, authenticated;

do $$
declare v text; n text;
begin
  v := pg_get_functiondef('public.rks_invoice_approval_decide(uuid,boolean,text,text)'::regprocedure);
  n := replace(v, 'if auth.uid() is distinct from v_turn then', 'if not public._rks_appr_may_decide(a.tenant_id, a.step) then');
  if n = v then raise exception '2710: decide not matched'; end if;
  execute n;

  v := pg_get_functiondef('public._rks_appr_json(uuid)'::regprocedure);
  n := replace(v, 'auth.uid() = public._rks_appr_user(a.tenant_id, a.step)', 'public._rks_appr_may_decide(a.tenant_id, a.step)');
  if n = v then raise exception '2710: _rks_appr_json not matched'; end if;
  execute n;

  v := pg_get_functiondef('public.rks_invoice_approval_count()'::regprocedure);
  n := replace(v, 'auth.uid() = public._rks_appr_user(a.tenant_id, a.step)', 'public._rks_appr_may_decide(a.tenant_id, a.step)');
  if n = v then raise exception '2710: count not matched'; end if;
  execute n;
end $$;

update public.rks_invoice_approval_rules set admins_may_approve = true, updated_at = now() where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430';

notify pgrst, 'reload schema';
