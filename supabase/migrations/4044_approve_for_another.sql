-- 4044 (Siddharth, 29 Dec 2026: "i should be able to have a drop down for approve for capt sir and seema too"): Siddharth alone may also give the approval of
-- another approver of a proforma, chosen one by one, at RKS and Kinetic. Siddharth's own approval counts only as Siddharth's.
-- The one person is kept in rks_invoice_approval_rules.approves_for, which no screen changes, and must be an active Admin of the company.
-- It is recorded as given by that person, for the approver (for_name): never as if the approver had pressed it. The order stays: both checkers, then the Final Checker.
-- Undo: 4044_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4044) then raise exception '4044 has already been run. Nothing was changed.'; end if; end $g$;

alter table public.rks_invoice_approval_rules add column approves_for uuid references public.profiles(id) on delete set null;
comment on column public.rks_invoice_approval_rules.approves_for is 'The one person who may give another approver''s approval (4044). Not changed from any screen.';
alter table public.rks_invoice_approval_steps add column for_name text;
comment on column public.rks_invoice_approval_steps.for_name is 'The approver whose approval this is, when decided_by gave it for them (4044).';

create function public._rks_appr_may_for(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select auth.uid() is not null and exists (select 1 from public._rks_appr_rules(p_tenant) r
    join public.memberships m on m.tenant_id = r.tenant_id and m.user_id = r.approves_for and m.role = 'admin'
    join public.profiles p on p.id = r.approves_for and p.status = 'Active'
   where r.approves_for = auth.uid() and r.tenant_id = public.auth_tenant_id()) $f$;
revoke all on function public._rks_appr_may_for(uuid) from public, anon, authenticated;

do $x$ declare r record; d text; k text := null; begin
  for r in select * from (values
    (1, 'public.rks_invoice_approval_decide(uuid,boolean,text,text)', $a$v_step int; v_me text;$a$, $b$v_step int; v_for int := nullif(current_setting('app.rks_appr_for', true), '')::int; v_me text;$b$),
    (2, 'public.rks_invoice_approval_decide(uuid,boolean,text,text)', $a$  v_step := public._rks_appr_my_step(a.id);$a$,
     $b$  v_step := public._rks_appr_my_step(a.id);
  -- 4044: given for another approver, whose turn it must be
  if v_for is not null then
    v_step := (select n from public._rks_appr_turn_steps(a.id) n where n = v_for and public._rks_appr_may_for(a.tenant_id) and public._rks_appr_user(a.tenant_id, n) is distinct from auth.uid());
    if v_step is null then raise exception 'You cannot decide for this approver now.' using errcode = 'insufficient_privilege'; end if;
    update public.notifications set read_at = now() where user_id = public._rks_appr_user(a.tenant_id, v_step) and type = 'invoice_approval' and link = '/invoice-approvals?open=' || a.id and read_at is null;
  end if;$b$),
    (3, 'public.rks_invoice_approval_decide(uuid,boolean,text,text)', $a$(approval_id, tenant_id, step, decision, comment, decided_by, decided_by_name)
  values (a.id, a.tenant_id, v_step, case when p_approve then 'Approved' else 'Rejected' end, v_c, auth.uid(), v_me);$a$,
     $b$(approval_id, tenant_id, step, decision, comment, decided_by, decided_by_name, for_name)
  values (a.id, a.tenant_id, v_step, case when p_approve then 'Approved' else 'Rejected' end, v_c, auth.uid(), v_me, case when v_for is not null then public._rks_appr_name(public._rks_appr_user(a.tenant_id, v_step)) end);$b$),
    -- a stand-in's final yes comes with the stand-in's own approval, not with one given for somebody else
    (4, 'public.rks_invoice_approval_decide(uuid,boolean,text,text)', $a$  if v_step < 3 and public._rks_appr_away(a.tenant_id)$a$, $b$  if v_step < 3 and v_for is null and public._rks_appr_away(a.tenant_id)$b$),
    (5, 'public._rks_appr_json(uuid)', $a$'can_comment', public._rks_appr_can_comment(a.id),$a$,
     $b$'may_for', case when a.status = 'Waiting' and public._rks_appr_may_for(a.tenant_id) then (select jsonb_agg(n order by n) from public._rks_appr_turn_steps(a.id) n where public._rks_appr_user(a.tenant_id, n) is distinct from auth.uid()) end, 'can_comment', public._rks_appr_can_comment(a.id),$b$),
    (6, 'public._rks_appr_json(uuid)', $a$public._rks_appr_label(n, coalesce(s.decided_by_name,$a$, $b$public._rks_appr_label(n, coalesce(s.for_name, s.decided_by_name,$b$),
    (7, 'public._rks_appr_json(uuid)', $a$'decision', s.decision,$a$, $b$'by', case when s.for_name is not null and public.is_admin() then s.decided_by_name end, 'decision', s.decision,$b$),
    (8, 'public._rks_appr_tell_next(uuid)', $a$split_part(s.decided_by_name, ' ', 1)$a$, $b$split_part(s.decided_by_name, ' ', 1) || coalesce(' for ' || split_part(s.for_name, ' ', 1), '')$b$)) v(n, s, a, b) order by n
  loop
    d := pg_get_functiondef(r.s::regprocedure);
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> 1 then raise exception '4044: % has changed (part %).', r.s, r.n; end if;
    if k is distinct from r.s then insert into public._functions_before (migration, signature, body) values (4044, r.s, d); k := r.s; end if;
    execute replace(d, r.a, r.b);
  end loop;
end $x$;

-- one approver's decision, given by the one person who may: every check of the ordinary decision runs, and it is recorded the same way
create function public.rks_invoice_approval_decide_for(p_approval uuid, p_step integer, p_approve boolean, p_comment text default null, p_seen text default null) returns jsonb
 language plpgsql security definer set search_path to 'public' as $f$
declare v jsonb;
begin
  if p_step is null or p_step not between 1 and 3 then raise exception 'Choose who you approve for.' using errcode = 'restrict_violation'; end if;
  perform set_config('app.rks_appr_for', p_step::text, true);
  v := public.rks_invoice_approval_decide(p_approval, p_approve, p_comment, p_seen);
  perform set_config('app.rks_appr_for', '', true);
  return v;
end $f$;
revoke all on function public.rks_invoice_approval_decide_for(uuid, integer, boolean, text, text) from public, anon;
grant execute on function public.rks_invoice_approval_decide_for(uuid, integer, boolean, text, text) to authenticated;

-- Siddharth, and no one else
do $w$ declare n int; begin
  update public.rks_invoice_approval_rules set approves_for = '594349ec-eea9-40e1-82c9-3cf75ec36ac2' where public.is_rks_tenant(tenant_id) or public.kl_tenant(tenant_id);
  get diagnostics n = row_count;
  if n <> 2 then raise exception '4044: expected RKS and Kinetic, found % companies.', n; end if;
end $w$;
insert into public._functions_before (migration, signature, body) values (4044, '(done)', 'select 1');
notify pgrst, 'reload schema';
