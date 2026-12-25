-- 2700 (Siddharth, 22 Dec 2026): "remove seema and capt khurana's approval for now". An approver's step can be paused without losing who
-- holds it. rks_invoice_approval_rules.skip_steps lists the paused steps; each request keeps the list it was sent with, so switching a step
-- back on later changes only requests sent after that. RKS now: Seema (1) and Capt. Khurana (3) paused, Siddharth (2) alone.
-- To switch them back on: update public.rks_invoice_approval_rules set skip_steps = '{}', updated_at = now();

alter table public.rks_invoice_approval_rules add column if not exists skip_steps smallint[] not null default '{}';
alter table public.rks_invoice_approval_rules drop constraint if exists rks_invoice_approval_skip_ok;
alter table public.rks_invoice_approval_rules add constraint rks_invoice_approval_skip_ok check (skip_steps <@ '{1,2,3}'::smallint[] and not ('{1,2,3}'::smallint[] <@ skip_steps));
alter table public.rks_invoice_approvals add column if not exists skip_steps smallint[] not null default '{}';

/* The next step after p_after that is not paused; null when none is left. */
create or replace function public._rks_appr_next(p_skip smallint[], p_after int) returns smallint
language sql immutable set search_path to 'public' as $$
  select min(n)::smallint from generate_series(p_after + 1, 3) n where n <> all(coalesce(p_skip, '{}')) $$;
revoke all on function public._rks_appr_next(smallint[], int) from public, anon, authenticated;

do $$
declare v text; n text;
begin
  -- approved = every step that was not paused when it was sent
  v := pg_get_functiondef('public._rks_appr_ok(uuid,text)'::regprocedure);
  n := replace(v, 's.decision = ''Approved'') = 3', 's.decision = ''Approved'') = 3 - cardinality(a.skip_steps)');
  if n = v then raise exception '2700: _rks_appr_ok not matched'; end if;
  execute n;

  -- send: starts at the first step that is not paused, and keeps the paused list
  v := pg_get_functiondef('public.rks_invoice_approval_send(uuid,text,text)'::regprocedure);
  n := replace(v, 'insert into public.rks_invoice_approvals (tenant_id, invoice_id, doc_kind, fingerprint, sent_ref, sent_by, sent_by_name, sent_note)',
                  'insert into public.rks_invoice_approvals (tenant_id, invoice_id, doc_kind, fingerprint, sent_ref, sent_by, sent_by_name, sent_note, step, skip_steps)');
  n := replace(n, 'nullif(left(trim(coalesce(p_note, '''')), 1000), ''''))', 'nullif(left(trim(coalesce(p_note, '''')), 1000), ''''), public._rks_appr_next(r.skip_steps, 0), r.skip_steps)');
  n := replace(n, 'This is already approved by all three. Nothing to send.', 'This is already approved. Nothing to send.');
  if n not like '%public._rks_appr_next(r.skip_steps, 0), r.skip_steps)%' or n not like '%sent_note, step, skip_steps)%' then raise exception '2700: send not matched'; end if;
  execute n;

  -- decide: moves to the next step that is not paused
  v := pg_get_functiondef('public.rks_invoice_approval_decide(uuid,boolean,text,text)'::regprocedure);
  n := replace(v, 'if a.step < 3 then', 'if public._rks_appr_next(a.skip_steps, a.step) is not null then');
  n := replace(n, 'set step = a.step + 1 where id = a.id', 'set step = public._rks_appr_next(a.skip_steps, a.step) where id = a.id');
  n := replace(n, 'public._rks_appr_user(a.tenant_id, a.step + 1)', 'public._rks_appr_user(a.tenant_id, public._rks_appr_next(a.skip_steps, a.step))');
  if n like '%a.step < 3%' or n like '%a.step + 1%' then raise exception '2700: decide not matched'; end if;
  execute n;

  -- the screens list only the steps that count for this request
  v := pg_get_functiondef('public._rks_appr_json(uuid)'::regprocedure);
  n := replace(v, 'on s.approval_id = a.id and s.step = n))', 'on s.approval_id = a.id and s.step = n where n <> all(a.skip_steps)))');
  if n = v then raise exception '2700: _rks_appr_json not matched'; end if;
  execute n;

  -- and the setup names only the approvers who are on
  v := pg_get_functiondef('public.rks_invoice_approval_setup()'::regprocedure);
  n := replace(v, 'jsonb_build_array(public._rks_appr_name(r.first_user), public._rks_appr_name(r.second_user), public._rks_appr_name(r.third_user))',
                  '(select jsonb_agg(public._rks_appr_name(t.u) order by t.k) from unnest(array[r.first_user, r.second_user, r.third_user]) with ordinality t(u, k) where t.k <> all(r.skip_steps))');
  if n = v then raise exception '2700: setup not matched'; end if;
  execute n;
end $$;

-- RKS: Siddharth alone for now
update public.rks_invoice_approval_rules set skip_steps = '{1,3}', updated_at = now() where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430';

notify pgrst, 'reload schema';
