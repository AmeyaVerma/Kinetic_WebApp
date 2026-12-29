-- 4044 (Siddharth, 29 Dec 2026): Siddharth alone may give all three approvals of a proforma with one Approve, at RKS and Kinetic.
-- The one person is kept in rks_invoice_approval_rules.approves_all, which no screen changes, and must be an active Admin of the company.
-- Every approval given this way is recorded under that person's own name, never under Seema's or Capt. Khurana's. The two still approve their own step as before.
-- An approval already given (or pre-approved by the Final Checker) stays theirs. Undo: 4044_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4044) then raise exception '4044 has already been run. Nothing was changed.'; end if; end $g$;

alter table public.rks_invoice_approval_rules add column approves_all uuid references public.profiles(id) on delete set null;
comment on column public.rks_invoice_approval_rules.approves_all is 'The one person whose Approve gives every approval still open (4044). Not changed from any screen.';

create function public._rks_appr_all(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select auth.uid() is not null and exists (select 1 from public._rks_appr_rules(p_tenant) r
    join public.memberships m on m.tenant_id = r.tenant_id and m.user_id = r.approves_all and m.role = 'admin'
    join public.profiles p on p.id = r.approves_all and p.status = 'Active'
   where r.approves_all = auth.uid() and r.tenant_id = public.auth_tenant_id()) $f$;
revoke all on function public._rks_appr_all(uuid) from public, anon, authenticated;

do $x$ declare r record; d text; k text := null; begin
  for r in select * from (values
    -- it is this person's turn as long as anything is open; their own step first
    (1, 'public._rks_appr_my_step(uuid)', $a$select min(n) from public._rks_appr_turn_steps(p_approval) n join public.rks_invoice_approvals a on a.id = p_approval
   where a.tenant_id = public.auth_tenant_id() and auth.uid() = public._rks_appr_user(a.tenant_id, n)$a$,
     $b$select coalesce((select min(n) from public._rks_appr_turn_steps(p_approval) n join public.rks_invoice_approvals a on a.id = p_approval
   where a.tenant_id = public.auth_tenant_id() and auth.uid() = public._rks_appr_user(a.tenant_id, n)),
   (select min(n) from public._rks_appr_turn_steps(p_approval) n join public.rks_invoice_approvals a on a.id = p_approval
   where a.tenant_id = public.auth_tenant_id() and a.status = 'Waiting' and public._rks_appr_all(a.tenant_id)))$b$),
    -- one yes gives the checkers' approvals still open; a pre-approval of the Final Checker then counts as theirs
    (2, 'public.rks_invoice_approval_decide(uuid,boolean,text,text)', $a$  -- 2930: the Final Checker pre-approved$a$,
     $b$  -- 4044: one yes for all three
  if public._rks_appr_all(a.tenant_id) then
    insert into public.rks_invoice_approval_steps (approval_id, tenant_id, step, decision, decided_by, decided_by_name)
    select a.id, a.tenant_id, n, 'Approved', auth.uid(), v_me from public._rks_appr_open_steps(a.id) n where n < 3 on conflict (approval_id, step) do nothing;
  end if;
  -- 2930: the Final Checker pre-approved$b$),
    (3, 'public.rks_invoice_approval_decide(uuid,boolean,text,text)', $a$  if exists (select 1 from public._rks_appr_open_steps(a.id)) then
    -- step = the first$a$,
     $b$  if public._rks_appr_all(a.tenant_id) then
    insert into public.rks_invoice_approval_steps (approval_id, tenant_id, step, decision, decided_by, decided_by_name)
    select a.id, a.tenant_id, n, 'Approved', auth.uid(), v_me from public._rks_appr_open_steps(a.id) n on conflict (approval_id, step) do nothing;
    -- nobody else has to look at it any more
    perform public._rks_appr_clear(a.id);
  end if;
  if exists (select 1 from public._rks_appr_open_steps(a.id)) then
    -- step = the first$b$),
    (4, 'public._rks_appr_json(uuid)', $a$'can_comment', public._rks_appr_can_comment(a.id),$a$,
     $b$'for_all', a.status = 'Waiting' and public._rks_appr_all(a.tenant_id), 'can_comment', public._rks_appr_can_comment(a.id),$b$),
    (5, 'public.rks_invoice_approval_setup()', $a$'Debit Note', r.on_debit_note,$a$, $b$'Debit Note', r.on_debit_note, 'for_all', public._rks_appr_all(r.tenant_id),$b$),
    (6, 'public.rks_approver_settings()', $a$'stand_in', r.stand_in,$a$, $b$'stand_in', r.stand_in, 'for_all', r.approves_all,$b$)) v(n, s, a, b) order by n
  loop
    d := pg_get_functiondef(r.s::regprocedure);
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> 1 then raise exception '4044: % has changed (part %).', r.s, r.n; end if;
    if k is distinct from r.s then insert into public._functions_before (migration, signature, body) values (4044, r.s, d); k := r.s; end if;
    execute replace(d, r.a, r.b);
  end loop;
end $x$;

-- Siddharth, and no one else
do $w$ declare n int; begin
  update public.rks_invoice_approval_rules set approves_all = '594349ec-eea9-40e1-82c9-3cf75ec36ac2' where public.is_rks_tenant(tenant_id) or public.kl_tenant(tenant_id);
  get diagnostics n = row_count;
  if n <> 2 then raise exception '4044: expected RKS and Kinetic, found % companies.', n; end if;
end $w$;
insert into public._functions_before (migration, signature, body) values (4044, '(done)', 'select 1');
notify pgrst, 'reload schema';
