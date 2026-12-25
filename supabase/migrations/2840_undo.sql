-- Undo 2840: every kind of document needs the three approvals again, in any order, staff see Step 1, 2, 3. Comments are kept in the table.
update public.rks_invoice_approval_rules set on_tax_invoice = true, on_credit_note = true, on_debit_note = true, updated_at = now();
create or replace function public._rks_appr_my_step(p_approval uuid) returns int
language sql stable security definer set search_path to 'public' as $$
  select min(n) from public._rks_appr_open_steps(p_approval) n join public.rks_invoice_approvals a on a.id = p_approval
   where a.tenant_id = public.auth_tenant_id() and auth.uid() = public._rks_appr_user(a.tenant_id, n) $$;
create or replace function public._rks_appr_label(p_step int, p_name text) returns text
language sql stable security definer set search_path to 'public' as $$
  select case when public.is_admin() then p_name else 'Step ' || p_step end $$;
do $mig$
declare v text; n text;
begin
  v := pg_get_functiondef('public._rks_appr_json(uuid)'::regprocedure);
  n := replace(v, $o$public._rks_appr_my_step(a.id) is not null, 'can_comment', public._rks_appr_can_comment(a.id),
  'comments', coalesce((select jsonb_agg(jsonb_build_object('name', public._rks_appr_label(c.step, c.by_name), 'comment', c.comment, 'at', c.created_at) order by c.created_at)
             from public.rks_invoice_approval_comments c where c.approval_id = a.id), '[]'::jsonb),
  'latest'$o$, $n$public._rks_appr_my_step(a.id) is not null,
  'latest'$n$);
  if n = v then raise exception '2840: _rks_appr_json(uuid) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public._rks_appr_tell_next(uuid)'::regprocedure);
  n := replace(v, $o$public._rks_appr_turn_steps(a.id) n) t$o$, $n$public._rks_appr_open_steps(a.id) n) t$n$);
  if n = v then raise exception '2840: _rks_appr_tell_next(uuid) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public._rks_appr_left(uuid)'::regprocedure);
  n := replace(v, $o$from public._rks_appr_turn_steps(p_approval) n join$o$, $n$from public._rks_appr_open_steps(p_approval) n join$n$);
  if n = v then raise exception '2840: _rks_appr_left(uuid) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.rks_invoice_approval_send(uuid,text,text)'::regprocedure);
  n := replace(v, $o$v_kind := case when i.doc_kind = 'Proforma' then coalesce(nullif(p_kind, ''), 'Proforma') else$o$, $n$v_kind := case when i.doc_kind = 'Proforma' then coalesce(nullif(p_kind, ''), 'Tax Invoice') else$n$);
  if n = v then raise exception '2840: rks_invoice_approval_send(uuid,text,text) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.rks_invoice_approval_decide(uuid,boolean,text,text)'::regprocedure);
  n := replace(v, $o$    -- the last of the checkers hands it to the Final Checker, who is told only now
    if v_step < 3 and not exists (select 1 from public._rks_appr_open_steps(a.id) n where n < 3) then perform public._rks_appr_tell_next(a.id); end if;
    return jsonb_build_object('result', 'next', 'next', public._rks_appr_left(a.id));$o$, $n$    return jsonb_build_object('result', 'next', 'next', public._rks_appr_left(a.id));$n$);
  if n = v then raise exception '2840: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$' was rejected by ' || case v_step when 3 then 'the Final Checker' else 'Checker ' || v_step end end$o$, $n$' was rejected at step ' || v_step end$n$);
  if n = v then raise exception '2840: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$  if v_step is null and public._rks_appr_can_comment(a.id) then
    raise exception 'You can approve or reject once % approved. Until then you can add a comment.', public._rks_appr_left(a.id) || case when position(' and ' in public._rks_appr_left(a.id)) > 0 then ' have' else ' has' end using errcode = 'insufficient_privilege';
  end if;
  if v_step is null then
$o$, $n$  if v_step is null then
$n$);
  if n = v then raise exception '2840: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$  -- Checker 1 and Checker 2 in any order, then the Final Checker
$o$, $n$  -- each of the three decides once, in any order
$n$);
  if n = v then raise exception '2840: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.guard_rks_invoice_approval()'::regprocedure);
  n := replace(v, $o$  -- 2840: only the proforma is approved. The tax invoice needs no approval of its own, but it is made from an approved proforma, so the
  -- approvals cannot be skipped by going straight to a tax invoice. Proformas older than the approvals are left alone, as before.
  if old.doc_kind = 'Proforma' and old.locked_at is null and not v_dry and (new.locked_at is not null or new.doc_kind is distinct from 'Proforma')
     and public._rks_appr_on(new.tenant_id, 'Proforma') and old.created_at >= r.starts_at and not public._rks_appr_ok(new.id, 'Proforma') then
    raise exception 'This proforma is not approved yet. Send it for approval first; the tax invoice then needs no approval of its own.' using errcode = 'restrict_violation';
  end if;

  -- a different company or side can never be used to slip past the check
$o$, $n$  -- a different company or side can never be used to slip past the check
$n$);
  if n = v then raise exception '2840: guard_rks_invoice_approval() not matched'; end if;
  v := n;
  n := replace(v, $o$It starts as a proforma, which needs the approvals.' using$o$, $n$It is final only after all three approvals.' using$n$);
  if n = v then raise exception '2840: guard_rks_invoice_approval() not matched'; end if;
  v := n;
  n := replace(v, $o$    if public._rks_appr_on(new.tenant_id, 'Proforma') and new.doc_kind = 'Tax Invoice' and (new.locked_at$o$, $n$    if public._rks_appr_on(new.tenant_id, new.doc_kind) and new.doc_kind <> 'Proforma' and (new.locked_at$n$);
  if n = v then raise exception '2840: guard_rks_invoice_approval() not matched'; end if;
  v := n;
  execute v;

end $mig$;
drop function public.rks_invoice_approval_comment(uuid, text);
drop function public._rks_appr_can_comment(uuid);
drop function public._rks_appr_turn_steps(uuid);
