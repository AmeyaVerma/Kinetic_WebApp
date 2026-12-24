-- 3313 (audit F123, F188). RKS.
-- F123: a proforma is locked from the moment it is sent. To change it, the person who sent it (or an admin) presses Take back, also after it is approved, until its
--   tax invoice is made. Saving it unchanged still works. Each round keeps what the invoice said, so the approvers see what changed since the round before.
-- F188: the approvers can be changed on a screen, and a stand-in gives the final yes while the Final Checker is away (owner: Siddharth for Capt. Khurana).

alter table public.rks_invoice_approvals add column if not exists snap jsonb;
alter table public.rks_invoice_approval_rules add column if not exists stand_in uuid, add column if not exists third_away boolean not null default false, add column if not exists third_away_until date;
update public.rks_invoice_approval_rules r set stand_in = r.second_user where r.stand_in is null and public.is_rks_tenant(r.tenant_id);

create or replace function public._rks_appr_snap(p_invoice uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('party', i.party_name, 'gstin', i.party_gstin, 'address', i.party_address, 'date', i.invoice_date, 'due', i.due_date, 'currency', i.currency, 'pos', i.place_of_supply, 'tax', i.tax_treatment,
    'subtotal', i.subtotal, 'tax_total', i.tax_total, 'total', i.grand_total, 'notes', i.notes,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('name', l.particulars, 'narration', l.narration, 'sac', l.sac_code, 'qty', l.qty, 'uom', l.uom, 'rate', l.rate, 'currency', l.currency, 'ex', l.ex_rate,
      'disc', l.discount, 'gst', l.gst_rate, 'total', l.line_total) order by l.line_no, l.id) from public.invoice_lines l where l.invoice_id = i.id), '[]'::jsonb)) from public.invoices i where i.id = p_invoice $$;
revoke all on function public._rks_appr_snap(uuid) from public, anon, authenticated;

create or replace function public._rks_appr_away(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select r.third_away and r.stand_in is not null and (r.third_away_until is null or r.third_away_until >= (now() at time zone 'Asia/Kolkata')::date) from public._rks_appr_rules(p_tenant) r), false) $$;
revoke all on function public._rks_appr_away(uuid) from public, anon, authenticated;

create or replace function public._rks_appr_user(p_tenant uuid, p_step integer) returns uuid language sql stable security definer set search_path to 'public' as $$
  select case p_step when 1 then r.first_user when 2 then r.second_user when 3 then case when public._rks_appr_away(p_tenant) then r.stand_in else r.third_user end end from public._rks_appr_rules(p_tenant) r $$;

create or replace function public._rks_appr_may_take_back(p_approval uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.rks_invoice_approvals a join public.invoices i on i.id = a.invoice_id and i.locked_at is null and i.deleted_at is null
    where a.id = p_approval and a.tenant_id = public.auth_tenant_id()
      and case when public.is_rks_tenant(a.tenant_id) then a.status in ('Waiting', 'Approved') and (public.is_admin() or (a.sent_by = auth.uid()
                 and (a.status = 'Waiting' or not exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null))))
               else a.status = 'Waiting' and a.sent_by = auth.uid() end) $$;
revoke all on function public._rks_appr_may_take_back(uuid) from public, anon, authenticated;

create or replace function public.rks_invoice_approval_take_back(p_approval uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare a public.rks_invoice_approvals%rowtype; v_rks boolean; v_me text;
begin
  select * into a from public.rks_invoice_approvals where id = p_approval and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  v_rks := public.is_rks_tenant(a.tenant_id);
  if auth.uid() is distinct from a.sent_by and not (v_rks and public.is_admin()) then raise exception 'Only % can take this back.', coalesce(a.sent_by_name, 'the person who sent it') using errcode = 'insufficient_privilege'; end if;
  if a.status <> 'Waiting' and not (v_rks and a.status = 'Approved') then raise exception 'This is no longer waiting.' using errcode = 'restrict_violation'; end if;
  if not public._rks_appr_may_take_back(a.id) then
    raise exception '%', case when exists (select 1 from public.invoices i where i.id = a.invoice_id and i.locked_at is not null) then 'The tax invoice is made, so this cannot be taken back. Correct it with a credit note.'
      else 'A payment is recorded on it. Ask an Admin to take it back.' end using errcode = 'restrict_violation'; end if;
  update public.rks_invoice_approvals set status = 'Withdrawn', closed_at = now() where id = a.id;
  perform public._rks_appr_clear(a.id);
  if a.sent_by is not null and a.sent_by is distinct from auth.uid() then
    select name into v_me from public.profiles where id = auth.uid();
    perform public.notify_user(a.tenant_id, a.sent_by, 'request_decided', a.doc_kind || ' ' || coalesce(a.sent_ref, '') || ' is taken back', 'An Admin opened it for a change. Send it for approval again.', '/invoice-approvals?open=' || a.id);
  end if;
end $$;

-- what this round changed against the one before; null for a first round or one from before 3313
create or replace function public.rks_invoice_approval_changes(p_approval uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('was', b.snap, 'now', a.snap, 'was_at', b.sent_at, 'was_status', b.status)
    from public.rks_invoice_approvals a join lateral (select x.snap, x.sent_at, x.status from public.rks_invoice_approvals x where x.invoice_id = a.invoice_id and x.id <> a.id and x.sent_at < a.sent_at and x.snap is not null
      order by x.sent_at desc limit 1) b on true
   where a.id = p_approval and a.snap is not null and a.tenant_id = public.auth_tenant_id() and public._rks_appr_may_see(a.tenant_id) $$;
revoke all on function public.rks_invoice_approval_changes(uuid) from public, anon;
grant execute on function public.rks_invoice_approval_changes(uuid) to authenticated;

do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    -- the round keeps what was sent
    array['public.rks_invoice_approval_send(uuid,text,text)', $a$sent_note, step, skip_steps)$a$, $b$sent_note, step, skip_steps, snap)$b$],
    array['public.rks_invoice_approval_send(uuid,text,text)', $a$public._rks_appr_next(r.skip_steps, 0), r.skip_steps)$a$, $b$public._rks_appr_next(r.skip_steps, 0), r.skip_steps, public._rks_appr_snap(i.id))$b$],
    -- the lock: an unchanged save passes, a change is refused and undone
    array['public.save_invoice(jsonb)', $a$v_fy text := public.fy_code(); v_no text;
begin$a$, $b$v_fy text := public.fy_code(); v_no text; v_sent text; v_sent_st text; -- 3313
begin$b$],
    array['public.save_invoice(jsonb)', $a$    v_kind := inv.doc_kind;
$a$, $b$    v_kind := inv.doc_kind;
    if public.is_rks_tenant(v_ten) then
      select a.fingerprint, a.status into v_sent, v_sent_st from public.rks_invoice_approvals a where a.invoice_id = v_id and a.status in ('Waiting', 'Approved') and a.finalised_at is null
         and a.fingerprint = public._rks_appr_fingerprint(v_id) order by a.sent_at desc limit 1;
    end if;
$b$],
    array['public.save_invoice(jsonb)', $a$  perform set_config('app.erp_invoice_fn', '', true);
  return v_id;$a$, $b$  perform set_config('app.erp_invoice_fn', '', true);
  if v_sent is not null and v_sent is distinct from public._rks_appr_fingerprint(v_id) then
    raise exception 'This proforma is %. Press Take back first, then change it and send it again.', case v_sent_st when 'Approved' then 'approved' else 'with the approvers' end using errcode = 'restrict_violation';
  end if;
  return v_id;$b$],
    array['public.delete_invoice(uuid,text)', $a$  select name into v_me from public.profiles where id = auth.uid();
$a$, $b$  if public.is_rks_tenant(inv.tenant_id) and exists (select 1 from public.rks_invoice_approvals a where a.invoice_id = inv.id and a.status in ('Waiting', 'Approved') and a.finalised_at is null) then
    raise exception 'This proforma has been sent for approval. Press Take back first, then delete it.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
$b$],
    -- the Final Checker's own pre-approval counts even if he is away by then; a stand-in who is the last to check gives the final yes with it
    array['public.rks_invoice_approval_decide(uuid,boolean,text,text)', $a$a.pre_approved_by is not distinct from public._rks_appr_user(a.tenant_id, 3) and not exists$a$,
      $b$a.pre_approved_by in (public._rks_appr_user(a.tenant_id, 3), (select r.third_user from public._rks_appr_rules(a.tenant_id) r)) and not exists$b$],
    array['public.rks_invoice_approval_decide(uuid,boolean,text,text)', $a$  if exists (select 1 from public._rks_appr_open_steps(a.id)) then
    -- step = $a$, $b$  if v_step < 3 and public._rks_appr_away(a.tenant_id) and auth.uid() = public._rks_appr_user(a.tenant_id, 3) and not exists (select 1 from public._rks_appr_open_steps(a.id) n where n < 3) then
    insert into public.rks_invoice_approval_steps (approval_id, tenant_id, step, decision, comment, decided_by, decided_by_name)
    values (a.id, a.tenant_id, 3, 'Approved', 'Final yes as stand-in', auth.uid(), v_me) on conflict (approval_id, step) do nothing;
  end if;
  if exists (select 1 from public._rks_appr_open_steps(a.id)) then
    -- step = $b$],
    array['public._rks_appr_json(uuid)', $a$ 'final', a.finalised_at$a$, $b$ 'may_take_back', public._rks_appr_may_take_back(a.id), 'resent', a.snap is not null and exists (select 1 from public.rks_invoice_approvals q where q.invoice_id = a.invoice_id and q.sent_at < a.sent_at and q.snap is not null),
  'stand_in_for', case when a.status = 'Waiting' and public.is_admin() and public._rks_appr_away(a.tenant_id) and auth.uid() = public._rks_appr_user(a.tenant_id, 3) then public._rks_appr_name((select r.third_user from public._rks_appr_rules(a.tenant_id) r)) end,
  'final', a.finalised_at$b$],
    array['public.rks_invoice_approval_setup()', $a$unnest(array[r.first_user, r.second_user, r.third_user])$a$, $b$unnest(array[r.first_user, r.second_user, public._rks_appr_user(r.tenant_id, 3)])$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3313: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

-- the settings card (admins)
create or replace function public.rks_approver_settings() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('first', r.first_user, 'second', r.second_user, 'third', r.third_user, 'stand_in', r.stand_in, 'away', r.third_away, 'until', r.third_away_until, 'away_now', public._rks_appr_away(r.tenant_id),
      'waiting', (select count(*) from public.rks_invoice_approvals a join public.invoices i on i.id = a.invoice_id and i.deleted_at is null where a.tenant_id = r.tenant_id and a.status = 'Waiting'),
      'people', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name) from public.memberships m join public.profiles p on p.id = m.user_id and p.status = 'Active'
                  where m.tenant_id = r.tenant_id and m.role = 'admin' and not coalesce(public._is_test_user(p.id), false)))
    from public._rks_appr_rules(public.auth_tenant_id()) r where r.tenant_id is not null and public.is_admin() and public.is_rks_tenant(r.tenant_id) $$;
revoke all on function public.rks_approver_settings() from public, anon;
grant execute on function public.rks_approver_settings() to authenticated;

create or replace function public.rks_approver_settings_set(p jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); o public.rks_invoice_approval_rules%rowtype; v_f uuid := (p ->> 'first')::uuid; v_s uuid := (p ->> 'second')::uuid; v_l uuid := (p ->> 'third')::uuid; v_i uuid := (p ->> 'stand_in')::uuid;
  v_away boolean := coalesce((p ->> 'away')::boolean, false); v_until date := nullif(p ->> 'until', '')::date; u uuid; was uuid[]; r record;
begin
  if not public.is_admin() or not public.is_rks_tenant(v_t) then raise exception 'Only an Admin can change the approvers.' using errcode = 'insufficient_privilege'; end if;
  select * into o from public.rks_invoice_approval_rules where tenant_id = v_t for update;
  if not found then raise exception 'Approvals are not set up for this company.' using errcode = 'no_data_found'; end if;
  if v_f is null or v_s is null or v_l is null or v_i is null then raise exception 'Choose a person in every box.' using errcode = 'restrict_violation'; end if;
  if v_f = v_s or v_f = v_l or v_s = v_l then raise exception 'The two checkers and the Final Checker must be three different people.' using errcode = 'restrict_violation'; end if;
  if v_i = v_l then raise exception 'The stand-in must be someone other than the Final Checker.' using errcode = 'restrict_violation'; end if;
  foreach u in array array[v_f, v_s, v_l, v_i] loop
    if not exists (select 1 from public.memberships m join public.profiles q on q.id = m.user_id and q.status = 'Active' where m.user_id = u and m.tenant_id = v_t and m.role = 'admin') then
      raise exception 'An approver must be an active Admin of this company.' using errcode = 'restrict_violation'; end if;
  end loop;
  if v_away and v_until is not null and v_until < (now() at time zone 'Asia/Kolkata')::date then raise exception 'The last day away has already passed.' using errcode = 'restrict_violation'; end if;
  was := array[public._rks_appr_user(v_t, 1), public._rks_appr_user(v_t, 2), public._rks_appr_user(v_t, 3)];
  update public.rks_invoice_approval_rules set first_user = v_f, second_user = v_s, third_user = v_l, stand_in = v_i, third_away = v_away, third_away_until = case when v_away then v_until end, updated_at = now() where tenant_id = v_t;
  perform public.audit_event('UPDATE', 'rks_invoice_approval_rules', v_t, jsonb_build_object('was', jsonb_build_object('first', o.first_user, 'second', o.second_user, 'third', o.third_user, 'stand_in', o.stand_in, 'away', o.third_away, 'until', o.third_away_until),
    'now', jsonb_build_object('first', v_f, 'second', v_s, 'third', v_l, 'stand_in', v_i, 'away', v_away, 'until', case when v_away then v_until end)));
  -- somebody who no longer decides a waiting proforma does not keep its notice
  update public.notifications x set read_at = now() from public.rks_invoice_approvals a where a.tenant_id = v_t and a.status = 'Waiting' and x.type = 'invoice_approval' and x.link = '/invoice-approvals?open=' || a.id
     and x.read_at is null and x.user_id = any (was) and not exists (select 1 from public._rks_appr_turn_steps(a.id) n where public._rks_appr_user(v_t, n) = x.user_id);
  -- whoever has to decide a waiting proforma now, and did not before, is told
  for r in select a.id, a.doc_kind, a.sent_ref, i.party_name, n, public._rks_appr_user(v_t, n) u from public.rks_invoice_approvals a join public.invoices i on i.id = a.invoice_id and i.deleted_at is null
            cross join lateral public._rks_appr_turn_steps(a.id) n where a.tenant_id = v_t and a.status = 'Waiting' and public._rks_appr_user(v_t, n) is distinct from was[n] loop
    perform public.notify_user(v_t, r.u, 'invoice_approval', r.doc_kind || ' ' || coalesce(r.sent_ref, '') || ' needs your approval', coalesce(r.party_name, 'Customer'), '/invoice-approvals?open=' || r.id);
  end loop;
  return public.rks_approver_settings();
end $$;
revoke all on function public.rks_approver_settings_set(jsonb) from public, anon;
grant execute on function public.rks_approver_settings_set(jsonb) to authenticated;
