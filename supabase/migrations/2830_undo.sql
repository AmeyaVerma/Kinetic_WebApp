-- Undo 2830: back to one approver at a time, in order. A request approved out of order must be sent again.
do $mig$
declare v text; n text;
begin
  v := pg_get_functiondef('public._rks_appr_json(uuid)'::regprocedure);
  n := replace(v, $o$public._rks_appr_my_step(a.id) is not null,
  'latest'$o$, $n$public._rks_appr_may_decide(a.tenant_id, a.step),
  'latest'$n$);
  if n = v then raise exception '2830: _rks_appr_json(uuid) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.rks_invoice_approval_count()'::regprocedure);
  n := replace(v, $o$public._rks_appr_my_step(a.id) is not null$o$, $n$public._rks_appr_may_decide(a.tenant_id, a.step)$n$);
  if n = v then raise exception '2830: rks_invoice_approval_count() not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public._rks_appr_tell_next(uuid)'::regprocedure);
  n := replace(v, $o$    '/invoice-approvals?open=' || a.id)
    from (select distinct public._rks_appr_user(a.tenant_id, n) u from public._rks_appr_open_steps(a.id) n) t where t.u is not null;$o$, $n$    '/invoice-approvals?open=' || a.id);$n$);
  if n = v then raise exception '2830: _rks_appr_tell_next(uuid) not matched'; end if;
  v := n;
  n := replace(v, $o$  perform public.notify_user(a.tenant_id, t.u, 'invoice_approval',$o$, $n$  perform public.notify_user(a.tenant_id, public._rks_appr_user(a.tenant_id, a.step), 'invoice_approval',$n$);
  if n = v then raise exception '2830: _rks_appr_tell_next(uuid) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.rks_invoice_approval_send(uuid,text,text)'::regprocedure);
  n := replace(v, $o$public._rks_appr_left(w.id)$o$, $n$public._rks_appr_label(w.step, public._rks_appr_name(public._rks_appr_user(i.tenant_id, w.step)))$n$);
  if n = v then raise exception '2830: rks_invoice_approval_send(uuid,text,text) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.rks_invoice_approval_decide(uuid,boolean,text,text)'::regprocedure);
  n := replace(v, $o$-- the last of the three approvals makes it final, whoever gives it.$o$, $n$-- the third approval makes it final.$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$  if exists (select 1 from public._rks_appr_open_steps(a.id)) then
    -- step = the first one still to come; the others already have their notice from when it was sent
    update public.rks_invoice_approvals set step = (select min(n) from public._rks_appr_open_steps(a.id) n) where id = a.id;
    return jsonb_build_object('result', 'next', 'next', public._rks_appr_left(a.id));
$o$, $n$  if public._rks_appr_next(a.skip_steps, a.step) is not null then
    update public.rks_invoice_approvals set step = public._rks_appr_next(a.skip_steps, a.step) where id = a.id;
    perform public._rks_appr_tell_next(a.id);
    return jsonb_build_object('result', 'next', 'next', public._rks_appr_name(public._rks_appr_user(a.tenant_id, public._rks_appr_next(a.skip_steps, a.step))));
$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$' was rejected at step ' || v_step end$o$, $n$' was rejected at step ' || a.step end$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$    update public.rks_invoice_approvals set status = 'Rejected', closed_at = now() where id = a.id;
    perform public._rks_appr_clear(a.id);
$o$, $n$    update public.rks_invoice_approvals set status = 'Rejected', closed_at = now() where id = a.id;
$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$values (a.id, a.tenant_id, v_step, case$o$, $n$values (a.id, a.tenant_id, a.step, case$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$    update public.rks_invoice_approvals set status = 'Changed', closed_at = now() where id = a.id;
    perform public._rks_appr_clear(a.id);
    return$o$, $n$    update public.rks_invoice_approvals set status = 'Changed', closed_at = now() where id = a.id;
    return$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$  -- each of the three decides once, in any order
  v_step := public._rks_appr_my_step(a.id);
  if v_step is null then
    raise exception 'This invoice is waiting for %.', public._rks_appr_left(a.id) using errcode = 'insufficient_privilege';
  end if;
  update public.notifications set read_at = now() where user_id = auth.uid() and type = 'invoice_approval' and link = '/invoice-approvals?open=' || a.id and read_at is null;
$o$, $n$  v_turn := public._rks_appr_user(a.tenant_id, a.step);
  if not public._rks_appr_may_decide(a.tenant_id, a.step) then
    raise exception 'This invoice is waiting for %.', public._rks_appr_name(v_turn) using errcode = 'insufficient_privilege';
  end if;
  perform public._rks_appr_clear(a.id);
$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$v_step int; v_me text;$o$, $n$v_turn uuid; v_me text;$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public._rks_appr_recheck(uuid)'::regprocedure);
  n := replace(v, $o$It needs all three approvals again.$o$, $n$It starts from the first approver.$n$);
  if n = v then raise exception '2830: _rks_appr_recheck(uuid) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.tg_rks_invoice_approval_changed()'::regprocedure);
  n := replace(v, $o$It needs all three approvals again.$o$, $n$It starts from the first approver.$n$);
  if n = v then raise exception '2830: tg_rks_invoice_approval_changed() not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.guard_rks_invoice_approval()'::regprocedure);
  n := replace(v, $o$all three approvals.$o$, $n$all three approval steps, in order.$n$);
  if n = v then raise exception '2830: guard_rks_invoice_approval() not matched'; end if;
  v := n;
  execute v;

end $mig$;
drop function public._rks_appr_my_step(uuid);
drop function public._rks_appr_left(uuid);
drop function public._rks_appr_open_steps(uuid);
