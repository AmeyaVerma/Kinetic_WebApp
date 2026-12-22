-- Undo 2770: names shown to everyone again, and the 22 Dec pause back (Seema and Capt. Khurana's steps off, any Admin may approve).
do $$
declare v text; n text;
begin
  v := pg_get_functiondef('public._rks_appr_json(uuid)'::regprocedure);
  n := replace(v, '''name'', public._rks_appr_label(n, coalesce(s.decided_by_name, public._rks_appr_name(public._rks_appr_user(a.tenant_id, n))))',
                  '''name'', coalesce(s.decided_by_name, public._rks_appr_name(public._rks_appr_user(a.tenant_id, n)))');
  execute n;
  v := pg_get_functiondef('public.rks_invoice_approval_setup()'::regprocedure);
  execute replace(v, 'jsonb_agg(public._rks_appr_label(t.k::int, public._rks_appr_name(t.u)) order by t.k)', 'jsonb_agg(public._rks_appr_name(t.u) order by t.k)');
  v := pg_get_functiondef('public.rks_invoice_approval_send(uuid,text,text)'::regprocedure);
  execute replace(v, 'public._rks_appr_label(w.step, public._rks_appr_name(public._rks_appr_user(i.tenant_id, w.step)))', 'public._rks_appr_name(public._rks_appr_user(i.tenant_id, w.step))');
  v := pg_get_functiondef('public.rks_invoice_approval_decide(uuid,boolean,text,text)'::regprocedure);
  execute replace(v, $n$case when exists (select 1 from public.memberships m where m.user_id = a.sent_by and m.tenant_id = a.tenant_id and m.role = 'admin') then ' was rejected by ' || v_me else ' was rejected at step ' || a.step end,$n$, $o$' was rejected by ' || v_me,$o$);
  v := pg_get_functiondef('public.guard_rks_invoice_approval()'::regprocedure);
  execute replace(v, $n$raise exception 'This % is not approved yet. It is final only after all three approval steps, in order.', lower(new.doc_kind) using errcode = 'restrict_violation';$n$,
    $o$raise exception 'This % is not approved yet. It is final only after %, % and % approve it, in that order.', lower(new.doc_kind),
        public._rks_appr_name(r.first_user), public._rks_appr_name(r.second_user), public._rks_appr_name(r.third_user) using errcode = 'restrict_violation';$o$);
end $$;
drop function if exists public._rks_appr_label(int, text);
update public.rks_invoice_approval_rules set skip_steps = '{1,3}', admins_may_approve = true, updated_at = now();
