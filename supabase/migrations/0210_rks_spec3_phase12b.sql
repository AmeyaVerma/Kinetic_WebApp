-- Phase 12b (RKS): tick undo (I8), year-close carry-forward (I9), costing review (E1.4), send log (E1.7), tasks from lifecycle steps (E1.9), comments with mentions (E1.10).
-- DRAFT: the number is set after Phase 12a lands. Not applied.

------------------------------------------------------------ I8: 10-second undo of a lifecycle tick
-- Only the person who ticked it, within 10 seconds, never the closing step; the booking lock (closed period) still refuses through the recompute.
create or replace function public.undo_ff_tick(p_ff uuid, p_step uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare t public.ff_lifecycle_ticks%rowtype; v_me text; v_closing boolean;
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can undo a tick.' using errcode = 'insufficient_privilege'; end if;
  select * into t from public.ff_lifecycle_ticks where ff_shipment_id = p_ff and step_id = p_step and tenant_id = public.auth_tenant_id() and unticked_at is null;
  if not found then raise exception 'There is nothing to undo.' using errcode = 'no_data_found'; end if;
  if t.ticked_by is distinct from auth.uid() then raise exception 'Only the person who ticked it can undo it.' using errcode = 'insufficient_privilege'; end if;
  if t.ticked_at < now() - interval '12 seconds' then raise exception 'The 10 seconds are over. Ask Documentation or Admin to untick it with a reason.' using errcode = 'restrict_violation'; end if;
  select is_closing into v_closing from public.lifecycle_steps where id = t.step_id;
  if coalesce(v_closing, false) then raise exception 'The closing step cannot be undone. It locks the booking.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.ff_shipments f where f.id = p_ff and coalesce(f.lc_closed, false)) then raise exception 'A closed booking cannot be changed.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.ff_lifecycle_ticks set unticked_at = now(), unticked_by = auth.uid(), unticked_by_name = coalesce(v_me, 'Staff'), untick_reason = 'Undone within 10 seconds' where id = t.id;
  perform public.ff_recompute_lifecycle(p_ff);
end $$;
revoke all on function public.undo_ff_tick(uuid, uuid) from public, anon;
grant execute on function public.undo_ff_tick(uuid, uuid) to authenticated;

------------------------------------------------------------ I9: closing a financial year carries unpaid invoices forward as prior-period lines
create table if not exists public.period_carry_forward (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  period_close_id uuid not null references public.period_closes(id) on delete cascade,
  invoice_id uuid not null,
  invoice_ref text,
  party_name text,
  currency text not null,
  amount numeric not null,
  invoice_date date,
  due_date date,
  carried_on timestamptz not null default now(),
  unique (period_close_id, invoice_id)
);
alter table public.period_carry_forward enable row level security;
drop policy if exists "admin and finance read carry forward" on public.period_carry_forward;
create policy "admin and finance read carry forward" on public.period_carry_forward for select using (public.auth_role() in ('admin', 'finance') and tenant_id = public.auth_tenant_id());

create or replace function public.close_period(p_kind text, p_start date) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_end date; v_id uuid; v_me text; v_months int;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can close a period.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_kind = 'month' then
    p_start := date_trunc('month', p_start)::date; v_end := (p_start + interval '1 month' - interval '1 day')::date;
  elsif p_kind = 'year' then
    if extract(month from p_start) <> 4 or extract(day from p_start) <> 1 then raise exception 'A financial year starts on 1 April.' using errcode = 'restrict_violation'; end if;
    v_end := (p_start + interval '1 year' - interval '1 day')::date;
    select count(*) into v_months from public.period_closes where tenant_id = v_ten and kind = 'month' and status = 'Closed' and period_start between p_start and v_end;
    if v_months < 12 then raise exception 'Close every month of the year first (% of 12 closed).', v_months using errcode = 'restrict_violation'; end if;
  else raise exception 'Close a month or a year.' using errcode = 'restrict_violation'; end if;
  if v_end >= current_date then raise exception 'A period can be closed only after its last day has passed.' using errcode = 'restrict_violation'; end if;
  insert into public.period_closes (tenant_id, kind, period_start, period_end, status, closed_by, closed_at) values (v_ten, p_kind, p_start, v_end, 'Closed', coalesce(v_me, 'Admin'), now())
  on conflict (tenant_id, kind, period_start) do update set status = 'Closed', closed_by = coalesce(v_me, 'Admin'), closed_at = now()
  where public.period_closes.status = 'Reopened'
  returning id into v_id;
  if v_id is null then raise exception 'That period is already closed.' using errcode = 'restrict_violation'; end if;
  if p_kind = 'year' then
    -- every Tax Invoice dated inside the year that is still unpaid becomes a prior-period line of the next year
    delete from public.period_carry_forward where period_close_id = v_id;
    insert into public.period_carry_forward (tenant_id, period_close_id, invoice_id, invoice_ref, party_name, currency, amount, invoice_date, due_date)
    select i.tenant_id, v_id, i.id, coalesce(i.erp_ref, i.invoice_no), i.party_name, i.currency, coalesce(i.grand_total, 0), coalesce(i.invoice_date, i.created_at::date), i.due_date
      from public.invoices i
     where i.tenant_id = v_ten and i.deleted_at is null and i.doc_kind = 'Tax Invoice' and i.paid_at is null and coalesce(i.status, '') <> 'Cancelled'
       and coalesce(i.invoice_date, i.created_at::date) between p_start and v_end;
  end if;
  perform public.audit_event('PERIOD_CLOSED', 'period_closes', v_id, jsonb_build_object('kind', p_kind, 'start', p_start, 'end', v_end));
  return v_id;
end $$;
revoke all on function public.close_period(text, date) from public, anon;
grant execute on function public.close_period(text, date) to authenticated;

-- reopening a year drops its carried lines (they are worked out again when it is closed again)
create or replace function public.tg_carry_forward_reopen() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.status = 'Reopened' and old.status = 'Closed' then delete from public.period_carry_forward where period_close_id = new.id; end if;
  return new;
end $$;
drop trigger if exists carry_forward_reopen on public.period_closes;
create trigger carry_forward_reopen after update on public.period_closes for each row execute function public.tg_carry_forward_reopen();

------------------------------------------------------------ E1.4: costing review (once per booking, at the last lifecycle step)
create table if not exists public.costing_reviews (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  reviewed_by uuid, reviewed_by_name text, reviewed_at timestamptz not null default now(), note text,
  unique (ff_shipment_id)
);
alter table public.costing_reviews enable row level security;
drop policy if exists "reports roles read costing reviews" on public.costing_reviews;
create policy "reports roles read costing reviews" on public.costing_reviews for select using (tenant_id = (select public.auth_tenant_id()) and (select public.has_tab('reports')));
drop trigger if exists costing_reviews_audit on public.costing_reviews;
create trigger costing_reviews_audit after insert or update or delete on public.costing_reviews for each row execute function public.audit_row_change();

create or replace function public.review_costing(p_ff uuid, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_me text;
begin
  if not public.has_tab('reports') then raise exception 'The costing sheet is for people with the Reports tab.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = v_ten and deleted_at is null) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id where t.ff_shipment_id = p_ff and t.unticked_at is null and s.is_closing) then
    raise exception 'The costing is reviewed at the last lifecycle step. Tick it first.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.costing_reviews (tenant_id, ff_shipment_id, reviewed_by, reviewed_by_name, note) values (v_ten, p_ff, auth.uid(), v_me, nullif(trim(coalesce(p_note, '')), ''));
exception when unique_violation then raise exception 'The costing was already reviewed.' using errcode = 'restrict_violation';
end $$;
revoke all on function public.review_costing(uuid, text) from public, anon;
grant execute on function public.review_costing(uuid, text) to authenticated;

------------------------------------------------------------ E1.7: send log (what was prepared, to whom, by whom; nothing is ever sent by the system)
create table if not exists public.send_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  channel text not null check (channel in ('email', 'whatsapp')),
  table_name text not null, record_id uuid, kind text, ref text, sent_to text, subject text,
  by_user uuid, by_name text, created_at timestamptz not null default now()
);
alter table public.send_log enable row level security;
drop policy if exists "admin reads send log" on public.send_log;
create policy "admin reads send log" on public.send_log for select using (public.auth_role() = 'admin' and tenant_id = (select public.auth_tenant_id()));
create or replace function public.log_send(p_channel text, p_table text, p_record uuid, p_kind text, p_ref text, p_to text, p_subject text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_me text;
begin
  if public.auth_role() in ('customer', 'agent') then raise exception 'Staff only.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.send_log (tenant_id, channel, table_name, record_id, kind, ref, sent_to, subject, by_user, by_name) values (public.auth_tenant_id(), p_channel, left(p_table, 60), p_record, left(p_kind, 60), left(p_ref, 80), left(p_to, 300), left(p_subject, 300), auth.uid(), v_me);
end $$;
revoke all on function public.log_send(text, text, uuid, text, text, text, text) from public, anon;
grant execute on function public.log_send(text, text, uuid, text, text, text, text) to authenticated;

------------------------------------------------------------ E1.10: comments with @mentions (staff only, cannot be edited or deleted)
create table if not exists public.record_comments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  table_name text not null check (table_name in ('ff_shipments', 'invoices', 'soa_months')),
  record_id uuid not null,
  author_id uuid, author_name text,
  body text not null check (length(trim(body)) > 0 and length(body) <= 4000),
  mentions uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists record_comments_rec_idx on public.record_comments (table_name, record_id, created_at);
alter table public.record_comments enable row level security;
drop policy if exists "staff read comments" on public.record_comments;
create policy "staff read comments" on public.record_comments for select using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) not in ('customer', 'agent'));
drop trigger if exists record_comments_audit on public.record_comments;
create trigger record_comments_audit after insert on public.record_comments for each row execute function public.audit_row_change();

-- everyone internal may pick a colleague to mention (work_members stays Admin and Documentation only)
create or replace function public.mention_members() returns table (user_id uuid, name text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public.auth_role() in ('customer', 'agent') then raise exception 'Staff only.' using errcode = 'insufficient_privilege'; end if;
  return query select m.user_id, coalesce(p.name, p.email) from public.memberships m join public.profiles p on p.id = m.user_id
    where m.tenant_id = public.auth_tenant_id() and m.role not in ('customer', 'agent') and p.status = 'Active' order by 2;
end $$;
revoke all on function public.mention_members() from public, anon;
grant execute on function public.mention_members() to authenticated;

create or replace function public.add_record_comment(p_table text, p_record uuid, p_body text, p_mentions uuid[]) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_me text; v_id uuid; v_ref text; v_link text; u uuid; v_ok uuid[] := '{}';
begin
  if public.auth_role() in ('customer', 'agent') then raise exception 'Staff only.' using errcode = 'insufficient_privilege'; end if;
  if p_table = 'ff_shipments' then select ref into v_ref from public.ff_shipments where id = p_record and tenant_id = v_ten and deleted_at is null; v_link := '/freight/' || p_record;
  elsif p_table = 'invoices' then select coalesce(erp_ref, invoice_no) into v_ref from public.invoices where id = p_record and tenant_id = v_ten and deleted_at is null; v_link := '/accounts';
  elsif p_table = 'soa_months' then select to_char(month, 'Mon YYYY') into v_ref from public.soa_months where id = p_record and tenant_id = v_ten; v_link := '/soa';
  else raise exception 'Comments are not available here.' using errcode = 'restrict_violation'; end if;
  if v_ref is null then raise exception 'That record does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  -- only real colleagues of this company can be mentioned
  select coalesce(array_agg(m.user_id), '{}') into v_ok from public.memberships m where m.tenant_id = v_ten and m.user_id = any(coalesce(p_mentions, '{}')) and m.role not in ('customer', 'agent');
  insert into public.record_comments (tenant_id, table_name, record_id, author_id, author_name, body, mentions) values (v_ten, p_table, p_record, auth.uid(), v_me, trim(p_body), v_ok) returning id into v_id;
  foreach u in array v_ok loop
    if u <> auth.uid() then perform public.notify_user(v_ten, u, 'mention', coalesce(v_me, 'Someone') || ' mentioned you', v_ref || ': ' || left(trim(p_body), 140), v_link); end if;
  end loop;
  return v_id;
end $$;
revoke all on function public.add_record_comment(text, uuid, text, uuid[]) from public, anon;
grant execute on function public.add_record_comment(text, uuid, text, uuid[]) to authenticated;

------------------------------------------------------------ E1.9: tasks from lifecycle steps (a tick creates the task for whoever owns the next step)
alter table public.lifecycle_steps add column if not exists owner_role text check (owner_role is null or owner_role in ('ops', 'documentation', 'finance', 'sales', 'admin'));
update public.lifecycle_steps set owner_role = case
  when name ~* 'invoice|payment|receipt|credit' then 'finance'
  when name ~* 'document|BL|CAN|MBL|HBL|IGM|manifest|filing|bill of entry|SOB|certificate' then 'documentation'
  else 'ops' end
 where owner_role is null;

create or replace function public.tg_task_from_step() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; nx record; v_who uuid;
begin
  select * into s from public.ff_shipments where id = new.ff_shipment_id;
  if not found or s.booking_type is null or new.skipped then return new; end if;
  select x.* into nx from public.ff_steps_for(new.ff_shipment_id) x
   where x.active and not x.is_closing and x.seq > (select seq from public.lifecycle_steps where id = new.step_id)
     and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = new.ff_shipment_id and t.step_id = x.id and t.unticked_at is null)
   order by x.seq limit 1;
  if not found or nx.owner_role is null then return new; end if;
  if exists (select 1 from public.work_items w where w.ff_shipment_id = new.ff_shipment_id and w.ref_kind = 'lifecycle_step' and w.ref_key = nx.name and w.status = 'Open') then return new; end if;
  select m.user_id into v_who from public.memberships m join public.profiles p on p.id = m.user_id
   where m.tenant_id = new.tenant_id and m.role = nx.owner_role and p.status = 'Active' order by p.name limit 1;
  if v_who is null then return new; end if;
  insert into public.work_items (tenant_id, ff_shipment_id, ref_kind, ref_key, assignee, what, created_by_name)
  values (new.tenant_id, new.ff_shipment_id, 'lifecycle_step', nx.name, v_who, 'Update lifecycle: ' || nx.name, 'Lifecycle');
  perform public.notify_user(new.tenant_id, v_who, 'work_assigned', 'New work: ' || nx.name, s.ref || ' · next lifecycle step', '/work');
  return new;
end $$;
drop trigger if exists ff_tick_task on public.ff_lifecycle_ticks;
create trigger ff_tick_task after insert on public.ff_lifecycle_ticks for each row execute function public.tg_task_from_step();

-- an Open task for a step closes by itself when that step is ticked
create or replace function public.tg_task_done_on_tick() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  update public.work_items set status = 'Done', done_at = now() where ff_shipment_id = new.ff_shipment_id and ref_kind = 'lifecycle_step' and ref_key = new.step_name and status = 'Open';
  return new;
end $$;
drop trigger if exists ff_tick_task_done on public.ff_lifecycle_ticks;
create trigger ff_tick_task_done before insert on public.ff_lifecycle_ticks for each row execute function public.tg_task_done_on_tick();
