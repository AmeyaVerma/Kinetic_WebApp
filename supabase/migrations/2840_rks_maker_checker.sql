-- 2840 (Siddharth, 23 Dec):
--  1. "approval from 3 admins is only needed for proforma invoices making not tax or linking to zoho": tax invoices, credit and debit notes and
--     the Zoho link need no approval. A tax invoice is still made only from an approved proforma (proformas older than the approvals excepted).
--  2. Staff see Maker, Checker 1, Checker 2, Final Checker; Admins still see the names.
--  3. "till seema and siddharth both confirm (in no order), capt sir can only view and comment, not approve/reject": the Final Checker decides
--     after both checkers, is told only then, and until then can add comments (rks_invoice_approval_comment). RKS and Kinetic. Undo: 2840_undo.sql.

update public.rks_invoice_approval_rules set on_proforma = true, on_tax_invoice = false, on_credit_note = false, on_debit_note = false, updated_at = now();

create table if not exists public.rks_invoice_approval_comments (
  id uuid primary key default gen_random_uuid(),
  approval_id uuid not null references public.rks_invoice_approvals(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  step smallint not null check (step between 1 and 3),
  comment text not null check (length(comment) between 1 and 1000),
  by_user uuid not null,
  by_name text not null,
  created_at timestamptz not null default now());
create index if not exists rks_invoice_approval_comments_approval on public.rks_invoice_approval_comments (approval_id, created_at);
alter table public.rks_invoice_approval_comments enable row level security;
revoke all on public.rks_invoice_approval_comments from public, anon, authenticated;

/* The steps that may be decided now: the two checkers while either is open, then the Final Checker. */
create or replace function public._rks_appr_turn_steps(p_approval uuid) returns setof int
language sql stable security definer set search_path to 'public' as $$
  select n from public._rks_appr_open_steps(p_approval) n
   where n < 3 or not exists (select 1 from public._rks_appr_open_steps(p_approval) x where x < 3) $$;

create or replace function public._rks_appr_my_step(p_approval uuid) returns int
language sql stable security definer set search_path to 'public' as $$
  select min(n) from public._rks_appr_turn_steps(p_approval) n join public.rks_invoice_approvals a on a.id = p_approval
   where a.tenant_id = public.auth_tenant_id() and auth.uid() = public._rks_appr_user(a.tenant_id, n) $$;

/* The Final Checker while the checkers are not done: may read and comment, not decide. */
create or replace function public._rks_appr_can_comment(p_approval uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public._rks_appr_open_steps(p_approval) n join public.rks_invoice_approvals a on a.id = p_approval
    where a.status = 'Waiting' and a.tenant_id = public.auth_tenant_id() and auth.uid() = public._rks_appr_user(a.tenant_id, n))
    and public._rks_appr_my_step(p_approval) is null $$;

create or replace function public._rks_appr_label(p_step int, p_name text) returns text
language sql stable security definer set search_path to 'public' as $$
  select case when public.is_admin() then p_name else case p_step when 3 then 'Final Checker' else 'Checker ' || p_step end end $$;

create or replace function public.rks_invoice_approval_comment(p_approval uuid, p_comment text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.rks_invoice_approvals%rowtype; v_c text := nullif(left(trim(coalesce(p_comment, '')), 1000), ''); v_step int; u record;
begin
  if v_c is null then raise exception 'Write a comment first.' using errcode = 'restrict_violation'; end if;
  select * into a from public.rks_invoice_approvals where id = p_approval and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if not public._rks_appr_can_comment(a.id) then raise exception 'You cannot comment here. If it is your turn, write the comment with your approval.' using errcode = 'insufficient_privilege'; end if;
  select min(n) into v_step from public._rks_appr_open_steps(a.id) n where auth.uid() = public._rks_appr_user(a.tenant_id, n);
  insert into public.rks_invoice_approval_comments (approval_id, tenant_id, step, comment, by_user, by_name)
  values (a.id, a.tenant_id, v_step, v_c, auth.uid(), public._rks_appr_name(auth.uid()));
  -- the maker and the checkers still to decide are told; staff read no name
  for u in select distinct x from (select a.sent_by x union select public._rks_appr_user(a.tenant_id, n) from public._rks_appr_turn_steps(a.id) n) t where x is not null and x <> auth.uid() loop
    perform public.notify_user(a.tenant_id, u.x, 'request_decided',
      case when exists (select 1 from public.memberships m where m.user_id = u.x and m.tenant_id = a.tenant_id and m.role = 'admin') then public._rks_appr_name(auth.uid()) else 'The Final Checker' end
        || ' commented on ' || a.doc_kind || ' ' || coalesce(a.sent_ref, ''), v_c, '/invoice-approvals?open=' || a.id);
  end loop;
end $$;

revoke all on function public._rks_appr_turn_steps(uuid), public._rks_appr_can_comment(uuid) from public, anon, authenticated;
revoke all on function public.rks_invoice_approval_comment(uuid, text) from public, anon;
grant execute on function public.rks_invoice_approval_comment(uuid, text) to authenticated;

do $mig$
declare v text; n text;
begin
  v := pg_get_functiondef('public._rks_appr_json(uuid)'::regprocedure);
  n := replace(v, $o$public._rks_appr_my_step(a.id) is not null,
  'latest'$o$, $n$public._rks_appr_my_step(a.id) is not null, 'can_comment', public._rks_appr_can_comment(a.id),
  'comments', coalesce((select jsonb_agg(jsonb_build_object('name', public._rks_appr_label(c.step, c.by_name), 'comment', c.comment, 'at', c.created_at) order by c.created_at)
             from public.rks_invoice_approval_comments c where c.approval_id = a.id), '[]'::jsonb),
  'latest'$n$);
  if n = v then raise exception '2840: _rks_appr_json(uuid) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public._rks_appr_tell_next(uuid)'::regprocedure);
  n := replace(v, $o$public._rks_appr_open_steps(a.id) n) t$o$, $n$public._rks_appr_turn_steps(a.id) n) t$n$);
  if n = v then raise exception '2840: _rks_appr_tell_next(uuid) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public._rks_appr_left(uuid)'::regprocedure);
  n := replace(v, $o$from public._rks_appr_open_steps(p_approval) n join$o$, $n$from public._rks_appr_turn_steps(p_approval) n join$n$);
  if n = v then raise exception '2840: _rks_appr_left(uuid) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.rks_invoice_approval_send(uuid,text,text)'::regprocedure);
  n := replace(v, $o$v_kind := case when i.doc_kind = 'Proforma' then coalesce(nullif(p_kind, ''), 'Tax Invoice') else$o$, $n$v_kind := case when i.doc_kind = 'Proforma' then coalesce(nullif(p_kind, ''), 'Proforma') else$n$);
  if n = v then raise exception '2840: rks_invoice_approval_send(uuid,text,text) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.rks_invoice_approval_decide(uuid,boolean,text,text)'::regprocedure);
  n := replace(v, $o$  -- each of the three decides once, in any order
$o$, $n$  -- Checker 1 and Checker 2 in any order, then the Final Checker
$n$);
  if n = v then raise exception '2840: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$  if v_step is null then
$o$, $n$  if v_step is null and public._rks_appr_can_comment(a.id) then
    raise exception 'You can approve or reject once % approved. Until then you can add a comment.', public._rks_appr_left(a.id) || case when position(' and ' in public._rks_appr_left(a.id)) > 0 then ' have' else ' has' end using errcode = 'insufficient_privilege';
  end if;
  if v_step is null then
$n$);
  if n = v then raise exception '2840: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$' was rejected at step ' || v_step end$o$, $n$' was rejected by ' || case v_step when 3 then 'the Final Checker' else 'Checker ' || v_step end end$n$);
  if n = v then raise exception '2840: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  n := replace(v, $o$    return jsonb_build_object('result', 'next', 'next', public._rks_appr_left(a.id));$o$, $n$    -- the last of the checkers hands it to the Final Checker, who is told only now
    if v_step < 3 and not exists (select 1 from public._rks_appr_open_steps(a.id) n where n < 3) then perform public._rks_appr_tell_next(a.id); end if;
    return jsonb_build_object('result', 'next', 'next', public._rks_appr_left(a.id));$n$);
  if n = v then raise exception '2840: rks_invoice_approval_decide(uuid,boolean,text,text) not matched'; end if;
  v := n;
  execute v;

  v := pg_get_functiondef('public.guard_rks_invoice_approval()'::regprocedure);
  n := replace(v, $o$    if public._rks_appr_on(new.tenant_id, new.doc_kind) and new.doc_kind <> 'Proforma' and (new.locked_at$o$, $n$    if public._rks_appr_on(new.tenant_id, 'Proforma') and new.doc_kind = 'Tax Invoice' and (new.locked_at$n$);
  if n = v then raise exception '2840: guard_rks_invoice_approval() not matched'; end if;
  v := n;
  n := replace(v, $o$It is final only after all three approvals.' using$o$, $n$It starts as a proforma, which needs the approvals.' using$n$);
  if n = v then raise exception '2840: guard_rks_invoice_approval() not matched'; end if;
  v := n;
  n := replace(v, $o$  -- a different company or side can never be used to slip past the check
$o$, $n$  -- 2840: only the proforma is approved. The tax invoice needs no approval of its own, but it is made from an approved proforma, so the
  -- approvals cannot be skipped by going straight to a tax invoice. Proformas older than the approvals are left alone, as before.
  if old.doc_kind = 'Proforma' and old.locked_at is null and not v_dry and (new.locked_at is not null or new.doc_kind is distinct from 'Proforma')
     and public._rks_appr_on(new.tenant_id, 'Proforma') and old.created_at >= r.starts_at and not public._rks_appr_ok(new.id, 'Proforma') then
    raise exception 'This proforma is not approved yet. Send it for approval first; the tax invoice then needs no approval of its own.' using errcode = 'restrict_violation';
  end if;

  -- a different company or side can never be used to slip past the check
$n$);
  if n = v then raise exception '2840: guard_rks_invoice_approval() not matched'; end if;
  v := n;
  execute v;

end $mig$;

-- requests that waited as a tax invoice or a note are no longer needed: closed, and the maker is told what to do instead
do $$ declare a record; begin
  for a in update public.rks_invoice_approvals set status = 'Withdrawn', closed_at = now() where status = 'Waiting' and doc_kind <> 'Proforma' returning * loop
    perform public._rks_appr_clear(a.id);
    if a.sent_by is not null then
      perform public.notify_user(a.tenant_id, a.sent_by, 'request_decided', a.doc_kind || ' ' || coalesce(a.sent_ref, '') || ' needs no approval now',
        'Only proformas are approved from today. Create the ' || lower(a.doc_kind) || ' from the invoice.', '/invoice-approvals?open=' || a.id);
    end if;
  end loop;
end $$;
