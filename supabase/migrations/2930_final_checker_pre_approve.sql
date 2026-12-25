/* Siddharth, 23 Dec: "show capt khurana approval pending for invoices in the card even if siddharth and seema havent approved, add the option for him to pre approve".
   His pre-approval sits on that one request: it becomes the final approval the moment both checkers have approved, and is gone if either rejects or the invoice changes. */
alter table public.rks_invoice_approvals add column if not exists pre_approved_at timestamptz, add column if not exists pre_approved_by uuid, add column if not exists pre_comment text;

create or replace function public.rks_invoice_pre_approve(p_approval uuid, p_on boolean, p_comment text default null, p_seen text default null) returns text
language plpgsql security definer set search_path to 'public' as $$
declare a public.rks_invoice_approvals%rowtype; v_inv uuid;
begin
  select x.invoice_id into v_inv from public.rks_invoice_approvals x where x.id = p_approval and x.tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  perform 1 from public.invoices where id = v_inv for update;
  select * into a from public.rks_invoice_approvals where id = p_approval for update;
  if a.status <> 'Waiting' then raise exception 'This invoice is no longer waiting.' using errcode = 'restrict_violation'; end if;
  if auth.uid() is distinct from public._rks_appr_user(a.tenant_id, 3) then raise exception 'Only the Final Checker can pre-approve.' using errcode = 'insufficient_privilege'; end if;
  if not public._rks_appr_can_comment(a.id) then raise exception 'Both checkers have approved: approve or reject it now.' using errcode = 'restrict_violation'; end if;
  if not coalesce(p_on, false) then
    update public.rks_invoice_approvals set pre_approved_at = null, pre_approved_by = null, pre_comment = null where id = a.id;
    return 'Pre-approval taken back.';
  end if;
  if a.fingerprint is distinct from public._rks_appr_fingerprint(v_inv) or (p_seen is not null and p_seen <> a.fingerprint) then raise exception 'This invoice was changed after it was sent. It comes back once it is sent again.' using errcode = 'restrict_violation'; end if;
  update public.rks_invoice_approvals set pre_approved_at = now(), pre_approved_by = auth.uid(), pre_comment = nullif(left(trim(coalesce(p_comment, '')), 1000), '') where id = a.id;
  return 'Pre-approved. It is final once ' || public._rks_appr_left(a.id) || case when position(' and ' in public._rks_appr_left(a.id)) > 0 then ' have' else ' has' end || ' approved.';
end $$;
revoke all on function public.rks_invoice_pre_approve(uuid, boolean, text, text) from public, anon;
grant execute on function public.rks_invoice_pre_approve(uuid, boolean, text, text) to authenticated;

create or replace function public.rks_invoice_approval_count() returns integer language sql stable security definer set search_path to 'public' as $$
  select count(*)::int from public.rks_invoice_approvals a join public.invoices i on i.id = a.invoice_id and i.deleted_at is null
   where a.tenant_id = public.auth_tenant_id() and a.status = 'Waiting' and (public._rks_appr_my_step(a.id) is not null or (a.pre_approved_at is null and public._rks_appr_can_comment(a.id))) $$;

do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public._rks_appr_json(uuid)'::regprocedure);
  n := replace(d, '''can_comment'', public._rks_appr_can_comment(a.id),', '''can_comment'', public._rks_appr_can_comment(a.id), ''pre_at'', a.pre_approved_at,');
  if n = d then raise exception 'json not matched'; end if; execute n;
  d := pg_get_functiondef('public.rks_invoice_approval_decide(uuid,boolean,text,text)'::regprocedure);
  n := replace(d, '  if exists (select 1 from public._rks_appr_open_steps(a.id)) then', '  -- 2930: the Final Checker pre-approved this very request: it counts the moment the last checker approves
  if v_step < 3 and a.pre_approved_at is not null and a.pre_approved_by is not distinct from public._rks_appr_user(a.tenant_id, 3) and not exists (select 1 from public._rks_appr_open_steps(a.id) n where n < 3) then
    insert into public.rks_invoice_approval_steps (approval_id, tenant_id, step, decision, comment, decided_by, decided_by_name)
    values (a.id, a.tenant_id, 3, ''Approved'', a.pre_comment, a.pre_approved_by, public._rks_appr_name(a.pre_approved_by)) on conflict (approval_id, step) do nothing;
  end if;
  if exists (select 1 from public._rks_appr_open_steps(a.id)) then');
  if n = d then raise exception 'decide not matched'; end if; execute n;
end $m$;

do $t$
declare capt uuid := '2aee237f-6dc4-4a4a-8fc6-4d77839cd579'; seema uuid := '75e73303-a118-4169-a636-e74549d5e03e'; sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8';
  t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; v uuid; v2 uuid; a uuid; b uuid; e text; j jsonb; n0 int; inv jsonb;
begin
  begin
    update public.profiles set active_tenant_id = t where id in (capt, seema, sid, sud);
    inv := jsonb_build_object('doc_type', 'sales', 'party_id', '3efbe0fe-704d-442a-a165-d265059eb3a4', 'invoice_date', current_date, 'currency', 'INR', 'lines', jsonb_build_array(jsonb_build_object('particulars', 'Test', 'qty', 1, 'rate', 100, 'currency', 'INR', 'gst_rate', 18)));
    perform set_config('request.jwt.claims', json_build_object('sub', capt, 'role', 'authenticated')::text, true); n0 := public.rks_invoice_approval_count();
    perform set_config('request.jwt.claims', json_build_object('sub', sud, 'role', 'authenticated')::text, true);
    v := public.save_invoice(inv); a := public.rks_invoice_approval_send(v, 'Proforma', null);
    v2 := public.save_invoice(inv); b := public.rks_invoice_approval_send(v2, 'Proforma', null);
    begin perform public.rks_invoice_pre_approve(a, true); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'Only the Final%' then raise exception 'P1 %', e; end if;
    perform set_config('request.jwt.claims', json_build_object('sub', sid, 'role', 'authenticated')::text, true);
    begin perform public.rks_invoice_pre_approve(a, true); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'Only the Final%' then raise exception 'P2 %', e; end if;
    perform set_config('request.jwt.claims', json_build_object('sub', capt, 'role', 'authenticated')::text, true);
    if public.rks_invoice_approval_count() <> n0 + 2 then raise exception 'P3 % %', n0, public.rks_invoice_approval_count(); end if;
    e := public.rks_invoice_pre_approve(a, true, 'Fine'); if e not like 'Pre-approved%' then raise exception 'P4 %', e; end if;
    perform public.rks_invoice_pre_approve(b, true);
    if public.rks_invoice_approval_count() <> n0 or (select status from public.rks_invoice_approvals where id = a) <> 'Waiting' then raise exception 'P5'; end if;
    perform public.rks_invoice_pre_approve(b, false); perform public.rks_invoice_pre_approve(b, true);
    perform set_config('request.jwt.claims', json_build_object('sub', sid, 'role', 'authenticated')::text, true);
    j := public.rks_invoice_approval_decide(a, true, null, null); if j ->> 'result' <> 'next' then raise exception 'P6 %', j; end if;
    if exists (select 1 from public.rks_invoice_approval_steps where approval_id = a and step = 3) then raise exception 'P7'; end if;
    perform set_config('request.jwt.claims', json_build_object('sub', seema, 'role', 'authenticated')::text, true);
    j := public.rks_invoice_approval_decide(a, true, null, null); if j ->> 'result' <> 'approved' or (select status from public.rks_invoice_approvals where id = a) <> 'Approved' then raise exception 'P8 %', j; end if;
    if (select decided_by from public.rks_invoice_approval_steps where approval_id = a and step = 3) <> capt then raise exception 'P9'; end if;
    -- a rejection wins over the pre-approval, and sending again starts without it
    j := public.rks_invoice_approval_decide(b, false, 'no', null); if j ->> 'result' <> 'rejected' then raise exception 'P10 %', j; end if;
    perform set_config('request.jwt.claims', json_build_object('sub', sud, 'role', 'authenticated')::text, true);
    b := public.rks_invoice_approval_send(v2, 'Proforma', null);
    if (select pre_approved_at from public.rks_invoice_approvals where id = b) is not null then raise exception 'P11'; end if;
    raise exception 'TESTS_OK';
  exception when others then
    if sqlerrm <> 'TESTS_OK' then raise; end if;
  end;
end $t$;
