-- 3313 undone: the patched functions get their old text back; the new columns stay (they hold the rounds already sent)
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.rks_invoice_approval_setup()', $b$unnest(array[r.first_user, r.second_user, public._rks_appr_user(r.tenant_id, 3)])$b$, $a$unnest(array[r.first_user, r.second_user, r.third_user])$a$],
    array['public._rks_appr_json(uuid)', $b$ 'may_take_back', public._rks_appr_may_take_back(a.id), 'resent', a.snap is not null and exists (select 1 from public.rks_invoice_approvals q where q.invoice_id = a.invoice_id and q.sent_at < a.sent_at and q.snap is not null),
  'stand_in_for', case when a.status = 'Waiting' and public.is_admin() and public._rks_appr_away(a.tenant_id) and auth.uid() = public._rks_appr_user(a.tenant_id, 3) then public._rks_appr_name((select r.third_user from public._rks_appr_rules(a.tenant_id) r)) end,
  'final', a.finalised_at$b$, $a$ 'final', a.finalised_at$a$],
    array['public.rks_invoice_approval_decide(uuid,boolean,text,text)', $b$  if v_step < 3 and public._rks_appr_away(a.tenant_id) and auth.uid() = public._rks_appr_user(a.tenant_id, 3) and not exists (select 1 from public._rks_appr_open_steps(a.id) n where n < 3) then
    insert into public.rks_invoice_approval_steps (approval_id, tenant_id, step, decision, comment, decided_by, decided_by_name)
    values (a.id, a.tenant_id, 3, 'Approved', 'Final yes as stand-in', auth.uid(), v_me) on conflict (approval_id, step) do nothing;
  end if;
  if exists (select 1 from public._rks_appr_open_steps(a.id)) then
    -- step = $b$, $a$  if exists (select 1 from public._rks_appr_open_steps(a.id)) then
    -- step = $a$],
    array['public.rks_invoice_approval_decide(uuid,boolean,text,text)', $b$a.pre_approved_by in (public._rks_appr_user(a.tenant_id, 3), (select r.third_user from public._rks_appr_rules(a.tenant_id) r)) and not exists$b$, $a$a.pre_approved_by is not distinct from public._rks_appr_user(a.tenant_id, 3) and not exists$a$],
    array['public.delete_invoice(uuid,text)', $b$  if public.is_rks_tenant(inv.tenant_id) and exists (select 1 from public.rks_invoice_approvals a where a.invoice_id = inv.id and a.status in ('Waiting', 'Approved') and a.finalised_at is null) then
    raise exception 'This proforma has been sent for approval. Press Take back first, then delete it.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
$b$, $a$  select name into v_me from public.profiles where id = auth.uid();
$a$],
    array['public.save_invoice(jsonb)', $b$  perform set_config('app.erp_invoice_fn', '', true);
  if v_sent is not null and v_sent is distinct from public._rks_appr_fingerprint(v_id) then
    raise exception 'This proforma is %. Press Take back first, then change it and send it again.', case v_sent_st when 'Approved' then 'approved' else 'with the approvers' end using errcode = 'restrict_violation';
  end if;
  return v_id;$b$, $a$  perform set_config('app.erp_invoice_fn', '', true);
  return v_id;$a$],
    array['public.save_invoice(jsonb)', $b$    v_kind := inv.doc_kind;
    if public.is_rks_tenant(v_ten) then
      select a.fingerprint, a.status into v_sent, v_sent_st from public.rks_invoice_approvals a where a.invoice_id = v_id and a.status in ('Waiting', 'Approved') and a.finalised_at is null
         and a.fingerprint = public._rks_appr_fingerprint(v_id) order by a.sent_at desc limit 1;
    end if;
$b$, $a$    v_kind := inv.doc_kind;
$a$],
    array['public.save_invoice(jsonb)', $b$v_fy text := public.fy_code(); v_no text; v_sent text; v_sent_st text; -- 3313
begin$b$, $a$v_fy text := public.fy_code(); v_no text;
begin$a$],
    array['public.rks_invoice_approval_send(uuid,text,text)', $b$public._rks_appr_next(r.skip_steps, 0), r.skip_steps, public._rks_appr_snap(i.id))$b$, $a$public._rks_appr_next(r.skip_steps, 0), r.skip_steps)$a$],
    array['public.rks_invoice_approval_send(uuid,text,text)', $b$sent_note, step, skip_steps, snap)$b$, $a$sent_note, step, skip_steps)$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3313 undo: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
create or replace function public._rks_appr_user(p_tenant uuid, p_step integer) returns uuid language sql stable security definer set search_path to 'public' as $$
  select case p_step when 1 then r.first_user when 2 then r.second_user when 3 then r.third_user end from public._rks_appr_rules(p_tenant) r $$;
create or replace function public.rks_invoice_approval_take_back(p_approval uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare a public.rks_invoice_approvals%rowtype;
begin
  select * into a from public.rks_invoice_approvals where id = p_approval and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if auth.uid() is distinct from a.sent_by then raise exception 'Only % can take this back.', coalesce(a.sent_by_name, 'the person who sent it') using errcode = 'insufficient_privilege'; end if;
  if a.status <> 'Waiting' then raise exception 'This is no longer waiting.' using errcode = 'restrict_violation'; end if;
  update public.rks_invoice_approvals set status = 'Withdrawn', closed_at = now() where id = a.id;
  perform public._rks_appr_clear(a.id);
end $$;
drop function if exists public.rks_approver_settings_set(jsonb);
drop function if exists public.rks_approver_settings();
drop function if exists public.rks_invoice_approval_changes(uuid);
drop function if exists public._rks_appr_may_take_back(uuid);
drop function if exists public._rks_appr_away(uuid);
drop function if exists public._rks_appr_snap(uuid);
