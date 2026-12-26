-- 3411 (F200): the history says when a change was made by a test run or a data fix and not by the person whose login it ran under, and proforma
-- approvals are in the history too.
-- 1. A data fix or test run says so itself, first thing in its transaction:  select set_config('app.by_system', 'what it is', true);
--    The app's own calls cannot set this.
-- 2. Lines already stored are recognised by their "device": the automated test browser names itself, and a change made with no browser at all was a script.
--    That column came on 13 Dec 2026, so lines before the 14th without it are left as they are.
insert into public._functions_before (migration, signature, body) select 3411, s, pg_get_functiondef(s::regprocedure)
  from unnest(array['public.audit_row_change()', 'public.record_history(text,uuid)', 'public.access_changes(uuid,integer)', 'public.rks_booking_history_detail(uuid)', 'public.rks_booking_history(uuid)', 'public.last_update_of(uuid)']) s on conflict do nothing;

create or replace function public._request_device() returns text language plpgsql stable set search_path to 'public' as $$
declare v text := nullif(btrim(coalesce(current_setting('app.by_system', true), '')), '');
begin
  if v is not null then return left('By system: ' || v, 300); end if;
  return nullif(left(current_setting('request.headers', true)::json ->> 'user-agent', 300), '');
exception when others then return null;
end $$;
revoke all on function public._request_device() from public, anon;
grant execute on function public._request_device() to authenticated, service_role;
-- the few functions that write their own history line get the device too
alter table public.audit_log alter column device set default public._request_device();

create or replace function public._audit_by_system(p_device text, p_action text, p_old jsonb, p_new jsonb, p_at timestamptz) returns boolean language sql immutable parallel safe set search_path to 'public' as $$
  select case when p_device is not null then p_device ~* '^By system|-Agent/\d|HeadlessChrome|Playwright|Puppeteer|^curl/|^python|^node'
    -- no browser: a script, unless the line was written by one of our own functions (those carry an "event") or is no plain edit
    else p_at >= timestamptz '2026-12-14 00:00+05:30' and (p_action = 'INSERT' or (p_action in ('UPDATE', 'DELETE') and p_old is not null)) and not coalesce(p_new ? 'event', false) end
$$;
revoke all on function public._audit_by_system(text, text, jsonb, jsonb, timestamptz) from public, anon, authenticated;

-- "Chitra Lad", or "By system (Chitra Lad's login)"; nothing when no login was used
create or replace function public._audit_who(p_actor uuid, p_device text, p_action text, p_old jsonb, p_new jsonb, p_at timestamptz) returns text language sql stable security definer set search_path to 'public' as $$
  select case when p_actor is null then null when public._audit_by_system(p_device, p_action, p_old, p_new, p_at) then 'By system (' || coalesce(p.name, 'a former user') || '''s login)' else p.name end
    from (select 1) one left join public.profiles p on p.id = p_actor
$$;
revoke all on function public._audit_who(uuid, text, text, jsonb, jsonb, timestamptz) from public, anon, authenticated;

create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn);
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception '3411: % is not as expected near: %', p_fn, left(p_old, 60); end if;
  execute replace(d, p_old, p_new);
end $$;

select pg_temp.swap('public.audit_row_change()', $a$  begin v_dev := nullif(left(current_setting('request.headers', true)::json ->> 'user-agent', 300), ''); exception when others then v_dev := null; end;$a$, $a$  v_dev := public._request_device(); -- 3411$a$);
-- the booking and container lines come from 3391's list, which carries the login; the device is looked up from the same history line
select pg_temp.swap('public.rks_booking_history_detail(uuid)', $a$coalesce((select p.name from public.profiles p where p.id = h.actor), 'System')$a$,
  $a$coalesce((select public._audit_who(a.actor_id, a.device, a.action, a.old_data, a.new_data, a.changed_at) from public.audit_log a where a.changed_at = h.at and a.actor_id = h.actor and a.tenant_id = v_t
                  and a.table_name in ('ff_shipments', 'ff_containers') limit 1), (select p.name from public.profiles p where p.id = h.actor), 'By system')$a$);
select pg_temp.swap('public.rks_booking_history(uuid)', $a$coalesce((select p.name from public.profiles p where p.id = a.actor_id), 'System') as who,$a$,
  $a$coalesce(public._audit_who(a.actor_id, a.device, a.action, a.old_data, a.new_data, a.changed_at), 'By system') as who,$a$);
select pg_temp.swap('public.last_update_of(uuid)', 'select a.changed_at, p.name', 'select a.changed_at, public._audit_who(a.actor_id, a.device, a.action, a.old_data, a.new_data, a.changed_at)');
-- staff may ask this for any record, and the approval lines written below carry an approver: staff never see those names
select pg_temp.swap('public.last_update_of(uuid)', 'where public.is_staff() and a.record_id = p_record', $a$where public.is_staff() and (a.table_name <> 'rks_invoice_approvals' or public.is_admin()) and a.record_id = p_record$a$);
select pg_temp.swap('public.access_changes(uuid,integer)', $a$coalesce(pa.name, 'system'), pp.name$a$, $a$coalesce(public._audit_who(a.actor_id, a.device, a.action, a.old_data, a.new_data, a.changed_at), 'By system'), pp.name$a$);
-- "given by" held a login's code for some ticks: show the person's name
select pg_temp.swap('public.access_changes(uuid,integer)', $a$coalesce(a.new_data ->> 'granted_by', a.old_data ->> 'granted_by')
$a$, $a$coalesce((select g.name from public.profiles g where g.id::text = coalesce(a.new_data ->> 'granted_by', a.old_data ->> 'granted_by')), a.new_data ->> 'granted_by', a.old_data ->> 'granted_by')
$a$);

-- 3. Proforma approvals. Every send, answer, take back and comment is written to the history from now on (Settings > Audit trail, Admin only)...
do $c$ declare d text; begin
  select pg_get_constraintdef(oid) into d from pg_constraint where conrelid = 'public.audit_log'::regclass and conname = 'audit_log_action_check';
  if d is null or position('''{' in d) = 0 then raise exception '3411: audit_log_action_check is not as expected'; end if;
  if position('APPROVAL_SENT' in d) = 0 then
    alter table public.audit_log drop constraint audit_log_action_check;
    execute 'alter table public.audit_log add constraint audit_log_action_check ' || replace(d, '''{', '''{APPROVAL_SENT,APPROVAL_APPROVED,APPROVAL_REJECTED,APPROVAL_COMMENT,APPROVAL_TAKEN_BACK,APPROVAL_CHANGED,APPROVAL_PRE_APPROVED,APPROVAL_PRE_UNDONE,');
  end if;
end $c$;
create or replace function public._log_invoice_approval(p_approval uuid, p_action text, p_actor uuid, p_data jsonb) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, new_data)
  select a.tenant_id, 'rks_invoice_approvals', a.id, p_action, p_actor, (select m.role from public.memberships m where m.user_id = p_actor and m.tenant_id = a.tenant_id limit 1),
         jsonb_strip_nulls(jsonb_build_object('event', p_action, 'invoice_id', a.invoice_id, 'document', a.doc_kind, 'number', a.sent_ref) || p_data)
    from public.rks_invoice_approvals a where a.id = p_approval;
end $$;
revoke all on function public._log_invoice_approval(uuid, text, uuid, jsonb) from public, anon, authenticated;

create or replace function public.tg_log_invoice_approval() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_table_name = 'rks_invoice_approval_steps' then
    perform public._log_invoice_approval(new.approval_id, 'APPROVAL_' || upper(new.decision), new.decided_by,
      jsonb_build_object('as', case new.step when 3 then 'Final Checker' else 'Checker ' || new.step end, 'comment', new.comment));
  elsif tg_table_name = 'rks_invoice_approval_comments' then
    perform public._log_invoice_approval(new.approval_id, 'APPROVAL_COMMENT', new.by_user, jsonb_build_object('comment', new.comment));
  elsif tg_op = 'INSERT' then
    perform public._log_invoice_approval(new.id, 'APPROVAL_SENT', new.sent_by, jsonb_build_object('comment', new.sent_note));
  else
    if new.status is distinct from old.status and new.status in ('Withdrawn', 'Changed') then
      perform public._log_invoice_approval(new.id, case new.status when 'Withdrawn' then 'APPROVAL_TAKEN_BACK' else 'APPROVAL_CHANGED' end, auth.uid(), '{}'::jsonb);
    end if;
    if new.pre_approved_at is distinct from old.pre_approved_at then
      perform public._log_invoice_approval(new.id, case when new.pre_approved_at is null then 'APPROVAL_PRE_UNDONE' else 'APPROVAL_PRE_APPROVED' end, coalesce(new.pre_approved_by, auth.uid()), jsonb_build_object('comment', new.pre_comment));
    end if;
  end if;
  return null;
end $$;
revoke all on function public.tg_log_invoice_approval() from public, anon, authenticated;
create or replace trigger zz_log_approval after insert or update of status, pre_approved_at on public.rks_invoice_approvals for each row execute function public.tg_log_invoice_approval();
create or replace trigger zz_log_approval after insert on public.rks_invoice_approval_steps for each row execute function public.tg_log_invoice_approval();
create or replace trigger zz_log_approval after insert on public.rks_invoice_approval_comments for each row execute function public.tg_log_invoice_approval();

-- ...and an invoice's own History lists them, the past ones too: those are read from the approvals themselves, so nothing old is rewritten.
create or replace function public._invoice_approval_history(p_invoice uuid) returns table(id uuid, action text, actor uuid, at timestamptz, note text) language sql stable security definer set search_path to 'public' as $$
  with a as (select * from public.rks_invoice_approvals x where x.invoice_id = p_invoice)
  select a.id, 'sent the ' || lower(a.doc_kind) || ' for approval', a.sent_by, a.sent_at, a.sent_note from a
  union all select s.id, lower(s.decision) || ' it as ' || case s.step when 3 then 'Final Checker' else 'Checker ' || s.step end, s.decided_by, s.decided_at, s.comment
    from a join public.rks_invoice_approval_steps s on s.approval_id = a.id
  union all select c.id, 'commented on it', c.by_user, c.created_at, c.comment from a join public.rks_invoice_approval_comments c on c.approval_id = a.id
  union all select l.id, case l.action when 'APPROVAL_TAKEN_BACK' then 'took it back' when 'APPROVAL_CHANGED' then 'changed it, so it needs approval again' when 'APPROVAL_PRE_UNDONE' then 'took the early approval back' else 'approved it ahead of the checkers' end, l.actor_id, l.changed_at, l.new_data ->> 'comment'
    from a join public.audit_log l on l.table_name = 'rks_invoice_approvals' and l.record_id = a.id and l.tenant_id = a.tenant_id and l.action in ('APPROVAL_TAKEN_BACK', 'APPROVAL_CHANGED', 'APPROVAL_PRE_APPROVED', 'APPROVAL_PRE_UNDONE')
$$;
revoke all on function public._invoice_approval_history(uuid) from public, anon, authenticated;

create or replace function public.record_history(p_table text, p_record uuid)
 returns table(id uuid, table_name text, action text, actor_name text, actor_role text, changed_at timestamp with time zone, old_data jsonb, new_data jsonb)
 language sql stable security definer set search_path to 'public' as $function$
  select * from (
    select a.id, a.table_name, a.action, coalesce(public._audit_who(a.actor_id, a.device, a.action, a.old_data, a.new_data, a.changed_at), 'By system'), a.actor_role, a.changed_at, case when public.is_admin() then a.old_data else public._strip_money(a.old_data) end, case when public.is_admin() then a.new_data else public._strip_money(a.new_data) end
      from public.audit_log a
     where (case when p_table = 'ff_shipments' then public.acc_gate('rb.history.view', public.auth_role() = 'admin') else public.auth_role() = 'admin' end) and a.tenant_id = public.auth_tenant_id() and a.record_id = p_record and a.table_name = p_table
       and not (a.action = 'UPDATE' and a.old_data is not null and a.new_data is not null and public._audit_core(a.table_name, a.old_data) = public._audit_core(a.table_name, a.new_data)) -- 3410
    union all
    select h.id, 'rks_invoice_approvals', h.action, coalesce((select p.name from public.profiles p where p.id = h.actor), 'By system'), null, h.at, null, case when nullif(btrim(h.note), '') is null then null else jsonb_build_object('comment', h.note) end
      from public._invoice_approval_history(p_record) h
     where p_table = 'invoices' and public.auth_role() = 'admin' and exists (select 1 from public.invoices i where i.id = p_record and i.tenant_id = public.auth_tenant_id())
  ) x (id, table_name, action, actor_name, actor_role, changed_at, old_data, new_data)
  order by x.changed_at desc limit 300
$function$;
