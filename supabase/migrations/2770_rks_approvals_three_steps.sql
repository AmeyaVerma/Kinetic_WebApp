-- 2770 (Siddharth, 22 Dec): "invoices again need 3 approvals from the admin, dont show the user it is getting approvals from the 3 admins
-- just show 3 steps". All three steps are back on, each decided by the Admin named for it (2700 and 2710 switched off), and a person who
-- is not an Admin sees "Step 1", "Step 2", "Step 3" wherever an approver's name was shown: the step dots, the notes, the waiting line,
-- the error texts and the notice when it is rejected. Admins still see the names. Undo: 2770_undo.sql.

/* The name of a step's approver as the signed-in person may see it: the name for an Admin, "Step n" for anyone else. */
create or replace function public._rks_appr_label(p_step int, p_name text) returns text
language sql stable security definer set search_path to 'public' as $$
  select case when public.is_admin() then p_name else 'Step ' || p_step end $$;
revoke all on function public._rks_appr_label(int, text) from public, anon, authenticated;

-- every company that has the rules (RKS and Kinetic Line)
update public.rks_invoice_approval_rules set skip_steps = '{}', admins_may_approve = false, updated_at = now();

do $$
declare v text; n text;
begin
  -- the list and the open request
  v := pg_get_functiondef('public._rks_appr_json(uuid)'::regprocedure);
  n := replace(v, '''name'', coalesce(s.decided_by_name, public._rks_appr_name(public._rks_appr_user(a.tenant_id, n)))',
                  '''name'', public._rks_appr_label(n, coalesce(s.decided_by_name, public._rks_appr_name(public._rks_appr_user(a.tenant_id, n))))');
  if n = v then raise exception '2770: _rks_appr_json not matched'; end if;
  execute n;

  -- the order shown on the invoice and the approvals page
  v := pg_get_functiondef('public.rks_invoice_approval_setup()'::regprocedure);
  n := replace(v, 'jsonb_agg(public._rks_appr_name(t.u) order by t.k)', 'jsonb_agg(public._rks_appr_label(t.k::int, public._rks_appr_name(t.u)) order by t.k)');
  if n = v then raise exception '2770: setup not matched'; end if;
  execute n;

  -- "Already sent. It is waiting for ..."
  v := pg_get_functiondef('public.rks_invoice_approval_send(uuid,text,text)'::regprocedure);
  n := replace(v, 'public._rks_appr_name(public._rks_appr_user(i.tenant_id, w.step))', 'public._rks_appr_label(w.step, public._rks_appr_name(public._rks_appr_user(i.tenant_id, w.step)))');
  if n = v then raise exception '2770: send not matched'; end if;
  execute n;

  -- the notice to the person who sent it: the name only when that person is an Admin
  v := pg_get_functiondef('public.rks_invoice_approval_decide(uuid,boolean,text,text)'::regprocedure);
  n := replace(v, $o$' was rejected by ' || v_me,$o$,
    $n$case when exists (select 1 from public.memberships m where m.user_id = a.sent_by and m.tenant_id = a.tenant_id and m.role = 'admin') then ' was rejected by ' || v_me else ' was rejected at step ' || a.step end,$n$);
  if n = v then raise exception '2770: decide not matched'; end if;
  execute n;

  -- the block when someone tries to make it final early
  v := pg_get_functiondef('public.guard_rks_invoice_approval()'::regprocedure);
  n := replace(v, $o$raise exception 'This % is not approved yet. It is final only after %, % and % approve it, in that order.', lower(new.doc_kind),
        public._rks_appr_name(r.first_user), public._rks_appr_name(r.second_user), public._rks_appr_name(r.third_user) using errcode = 'restrict_violation';$o$,
    $n$raise exception 'This % is not approved yet. It is final only after all three approval steps, in order.', lower(new.doc_kind) using errcode = 'restrict_violation';$n$);
  if n = v then raise exception '2770: guard not matched'; end if;
  execute n;
end $$;
