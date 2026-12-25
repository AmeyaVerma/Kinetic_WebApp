-- 2830 (Siddharth, 22 Dec): "any admin should be able to approve at any time, final will be capt. khurana but even if capt. khurana approved
-- me and seema ma'am have to approve as well". The three named Admins (Seema, Siddharth, Capt. Khurana) each decide once, in any order; the
-- invoice is approved (and a tax invoice made final) only when all three have, whoever is last. All three are told when it is sent. One
-- rejection still sends it back. RKS and Kinetic; requests already waiting follow the new rule at once. Undo: 2830_undo.sql.

create or replace function public._rks_appr_open_steps(p_approval uuid) returns setof int
language sql stable security definer set search_path to 'public' as $$
  select n from public.rks_invoice_approvals a cross join generate_series(1, 3) n
   where a.id = p_approval and n <> all(a.skip_steps)
     and not exists (select 1 from public.rks_invoice_approval_steps s where s.approval_id = a.id and s.step = n) $$;

/* The signed-in person's own step on this request, if they still have to decide it; otherwise null. */
create or replace function public._rks_appr_my_step(p_approval uuid) returns int
language sql stable security definer set search_path to 'public' as $$
  select min(n) from public._rks_appr_open_steps(p_approval) n join public.rks_invoice_approvals a on a.id = p_approval
   where a.tenant_id = public.auth_tenant_id() and auth.uid() = public._rks_appr_user(a.tenant_id, n) $$;

/* Who still has to approve: names for an Admin, "Step n" for anyone else. */
create or replace function public._rks_appr_left(p_approval uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  select string_agg(public._rks_appr_label(n, public._rks_appr_name(public._rks_appr_user(a.tenant_id, n))), ' and ' order by n)
    from public._rks_appr_open_steps(p_approval) n join public.rks_invoice_approvals a on a.id = p_approval $$;

revoke all on function public._rks_appr_open_steps(uuid), public._rks_appr_my_step(uuid), public._rks_appr_left(uuid) from public, anon, authenticated;

do $mig$
declare v text; n text;
begin
  v := pg_get_functiondef('public._rks_appr_json(uuid)'::regprocedure);
  n := replace(v, $o$public._rks_appr_may_decide(a.tenant_id, a.step),
  'latest'$o$, $n$public._rks_appr_my_step(a.id) is not null,
  'latest'$n$);
  if n = v then raise exception '2830: _rks_appr_json(uuid) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.rks_invoice_approval_count()'::regprocedure);
  n := replace(v, $o$public._rks_appr_may_decide(a.tenant_id, a.step)$o$, $n$public._rks_appr_my_step(a.id) is not null$n$);
  if n = v then raise exception '2830: rks_invoice_approval_count() not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public._rks_appr_tell_next(uuid)'::regprocedure);
  n := replace(v, $o$  perform public.notify_user(a.tenant_id, public._rks_appr_user(a.tenant_id, a.step), 'invoice_approval',$o$, $n$  perform public.notify_user(a.tenant_id, t.u, 'invoice_approval',$n$);
  if n = v then raise exception '2830: _rks_appr_tell_next(uuid) not matched'; end if;
  v := n;
  n := replace(v, $o$    '/invoice-approvals?open=' || a.id);$o$, $n$    '/invoice-approvals?open=' || a.id)
    from (select distinct public._rks_appr_user(a.tenant_id, n) u from public._rks_appr_open_steps(a.id) n) t where t.u is not null;$n$);
  if n = v then raise exception '2830: _rks_appr_tell_next(uuid) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.rks_invoice_approval_send(uuid,text,text)'::regprocedure);
  n := replace(v, $o$public._rks_appr_label(w.step, public._rks_appr_name(public._rks_appr_user(i.tenant_id, w.step)))$o$, $n$public._rks_appr_left(w.id)$n$);
  if n = v then raise exception '2830: rks_invoice_approval_send(uuid,text,text) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.rks_invoice_approval_decide(uuid,boolean,text,text)'::regprocedure);
  n := replace(v, $o$v_turn uuid; v_me text;$o$, $n$v_step int; v_me text;$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$  v_turn := public._rks_appr_user(a.tenant_id, a.step);
  if not public._rks_appr_may_decide(a.tenant_id, a.step) then
    raise exception 'This invoice is waiting for %.', public._rks_appr_name(v_turn) using errcode = 'insufficient_privilege';
  end if;
  perform public._rks_appr_clear(a.id);
$o$, $n$  -- each of the three decides once, in any order
  v_step := public._rks_appr_my_step(a.id);
  if v_step is null then
    raise exception 'This invoice is waiting for %.', public._rks_appr_left(a.id) using errcode = 'insufficient_privilege';
  end if;
  update public.notifications set read_at = now() where user_id = auth.uid() and type = 'invoice_approval' and link = '/invoice-approvals?open=' || a.id and read_at is null;
$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$    update public.rks_invoice_approvals set status = 'Changed', closed_at = now() where id = a.id;
    return$o$, $n$    update public.rks_invoice_approvals set status = 'Changed', closed_at = now() where id = a.id;
    perform public._rks_appr_clear(a.id);
    return$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$values (a.id, a.tenant_id, a.step, case$o$, $n$values (a.id, a.tenant_id, v_step, case$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$    update public.rks_invoice_approvals set status = 'Rejected', closed_at = now() where id = a.id;
$o$, $n$    update public.rks_invoice_approvals set status = 'Rejected', closed_at = now() where id = a.id;
    perform public._rks_appr_clear(a.id);
$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$' was rejected at step ' || a.step end$o$, $n$' was rejected at step ' || v_step end$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$  if public._rks_appr_next(a.skip_steps, a.step) is not null then
    update public.rks_invoice_approvals set step = public._rks_appr_next(a.skip_steps, a.step) where id = a.id;
    perform public._rks_appr_tell_next(a.id);
    return jsonb_build_object('result', 'next', 'next', public._rks_appr_name(public._rks_appr_user(a.tenant_id, public._rks_appr_next(a.skip_steps, a.step))));
$o$, $n$  if exists (select 1 from public._rks_appr_open_steps(a.id)) then
    -- step = the first one still to come; the others already have their notice from when it was sent
    update public.rks_invoice_approvals set step = (select min(n) from public._rks_appr_open_steps(a.id) n) where id = a.id;
    return jsonb_build_object('result', 'next', 'next', public._rks_appr_left(a.id));
$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$-- the third approval makes it final.$o$, $n$-- the last of the three approvals makes it final, whoever gives it.$n$);
  if n = v then raise exception '2830: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public._rks_appr_recheck(uuid)'::regprocedure);
  n := replace(v, $o$It starts from the first approver.$o$, $n$It needs all three approvals again.$n$);
  if n = v then raise exception '2830: _rks_appr_recheck(uuid) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.tg_rks_invoice_approval_changed()'::regprocedure);
  n := replace(v, $o$It starts from the first approver.$o$, $n$It needs all three approvals again.$n$);
  if n = v then raise exception '2830: tg_rks_invoice_approval_changed() not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.guard_rks_invoice_approval()'::regprocedure);
  n := replace(v, $o$all three approval steps, in order.$o$, $n$all three approvals.$n$);
  if n = v then raise exception '2830: guard_rks_invoice_approval() not matched'; end if;
  v := n;
  execute v;

end $mig$;
