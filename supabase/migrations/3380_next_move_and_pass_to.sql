-- 3380 (RKS audit F77, F148, F190, part of F187). Work that finds the right person. RKS only; Kinetic and Fedrex keep what they have.
-- F77: a ticked Lifecycle step no longer makes a task (all 58 went to one person; the Lifecycle and "My work today" already show the next step).
-- F148: three notices, each once per booking to one person: the customer has paid everything so the DO can go, the line is paid (both to the documents
--   person), the DO is released (to the containers person). None names an amount.
-- F187: "Line paid" on a booking: every line invoice is matched to a bank payment or paid in Zoho, or Accounts pressed "Line paid". The press is a mark
--   only: no payment, no bill and no amount is made. A line invoice that comes in after the mark opens it again.
-- F190: anyone who works on bookings can pass a job on a booking to a colleague (what, by when). It lands in their list, and the sender is told when it is done.
insert into public._functions_before (migration, signature, body)
select 3380, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.tg_task_from_step()', 'public.work_assign(jsonb)', 'public.work_members()', 'public.work_set_status(uuid,text)']) x on conflict do nothing;

-- how the office calls a colleague ("Sudarshan sir"); empty means the name. Used here, on Home and on Delivery orders (3383)
alter table public.profiles add column if not exists known_as text;

-- the one person a lane's work goes to, read from their boxes on the Permissions page, so changing the person there moves the work too
create or replace function public._work_person(p_tenant uuid, p_lane text) returns uuid language sql stable security definer set search_path to 'public' as $function$
  select m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
   where m.tenant_id = p_tenant and p.status = 'Active'
     and public.holds_staff(m.user_id, m.tenant_id, case p_lane when 'documents' then 'home.card.missing.view' when 'accounts' then 'acc.receipts.use' when 'containers' then 'rb.container.repairs.use' end)
   order by p.name limit 1
$function$;
revoke all on function public._work_person(uuid, text) from public, anon, authenticated;

create table if not exists public.ff_line_paid (
  ff_shipment_id uuid primary key references public.ff_shipments (id) on delete cascade, tenant_id uuid not null references public.tenants (id),
  paid_on date not null, marked_by uuid, marked_by_name text, marked_at timestamptz not null default now());
alter table public.ff_line_paid enable row level security;
revoke all on public.ff_line_paid from public, anon, authenticated;

create table if not exists public.ff_told (
  ff_shipment_id uuid not null references public.ff_shipments (id) on delete cascade, what text not null, told uuid, told_at timestamptz not null default now(), primary key (ff_shipment_id, what));
alter table public.ff_told enable row level security;
revoke all on public.ff_told from public, anon, authenticated;

-- the day the line was fully paid, or null. (no known day: the day it was marked or seen)
create or replace function public._line_paid_on(p_ff uuid) returns date language sql stable security definer set search_path to 'public' as $function$
  with d as (select x.id, x.tenant_id, x.created_at, x.zoho_bill_id,
                    (select max(t.date) from public.bank_txn_links k join public.zoho_bank_txns t on t.tenant_id = k.tenant_id and t.txn_id = k.txn_id where k.purchase_doc_id = x.id and k.removed_at is null) bank,
                    (select max((z.changed_at at time zone 'Asia/Kolkata')::date) from public.zoho_books_docs z where z.tenant_id = x.tenant_id and z.kind = 'bill' and z.zoho_id = x.zoho_bill_id and lower(z.status) = 'paid' and z.removed_at is null) books
               from public.sales_purchase_docs x where x.ff_shipment_id = p_ff and x.removed_at is null and x.kind in ('freight', 'local'))
  select case when count(*) = 0 then (select m.paid_on from public.ff_line_paid m where m.ff_shipment_id = p_ff)
              when bool_and(coalesce(bank, books) is not null) then max(coalesce(bank, books))
              else (select m.paid_on from public.ff_line_paid m where m.ff_shipment_id = p_ff and m.marked_at >= max(d.created_at)) end from d
$function$;
revoke all on function public._line_paid_on(uuid) from public, anon, authenticated;

create or replace function public.rks_line_paid_set(p_ff uuid, p_on date default null, p_off boolean default false) returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); s public.ff_shipments%rowtype; v_day date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_t is null or not public.is_rks_tenant(v_t) or not (public.is_admin() or public.can('acc.receipts.use')) then raise exception 'Only Accounts or an Admin can say that the line is paid.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = v_t and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if p_off then
    delete from public.ff_line_paid where ff_shipment_id = p_ff;
    perform public._tell_next_move(p_ff); -- the notice no longer holds
    return; end if;
  if coalesce(p_on, v_day) > v_day then raise exception 'The day the line was paid cannot be in the future.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_on, v_day) < v_day - 365 then raise exception 'That day is more than a year ago. Check the date.' using errcode = 'restrict_violation'; end if;
  insert into public.ff_line_paid (ff_shipment_id, tenant_id, paid_on, marked_by, marked_by_name)
  values (p_ff, v_t, coalesce(p_on, v_day), auth.uid(), (select name from public.profiles where id = auth.uid()))
  on conflict (ff_shipment_id) do update set paid_on = excluded.paid_on, marked_by = excluded.marked_by, marked_by_name = excluded.marked_by_name, marked_at = now();
end $function$;
revoke all on function public.rks_line_paid_set(uuid, date, boolean) from public, anon;
grant execute on function public.rks_line_paid_set(uuid, date, boolean) to authenticated;

-- tells the next person, once
create or replace function public._tell_next_move(p_ff uuid) returns void language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; v_docs uuid; v_box uuid; v_in boolean; v_out boolean; n int;
begin
  select * into s from public.ff_shipments where id = p_ff;
  if not found or not public.is_rks_tenant(s.tenant_id) or s.booking_type is distinct from 'Import' or s.deleted_at is not null or coalesce(s.is_test, false)
     or coalesce(s.lc_closed, false) or s.closed_at is not null or s.parent_id is not null then return; end if;
  select coalesce(bool_or(l.code = 'imp_do_received'), false), coalesce(bool_or(l.code = 'imp_do_release_cha'), false) into v_in, v_out
    from public.ff_lifecycle_ticks t join public.lifecycle_steps l on l.id = t.step_id
   where t.ff_shipment_id = p_ff and t.unticked_at is null and not coalesce(t.skipped, false) and l.code in ('imp_do_received', 'imp_do_release_cha');
  v_in := v_in or exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'DO' and d.deleted_at is null);
  if v_out then
    v_box := public._work_person(s.tenant_id, 'containers');
    if v_box is null then return; end if;
    insert into public.ff_told (ff_shipment_id, what, told) values (p_ff, 'do_released', v_box) on conflict do nothing;
    if found and v_box is distinct from auth.uid() then
      select count(*) into n from public.ff_containers where ff_shipment_id = p_ff;
      perform public.notify_user(s.tenant_id, v_box, 'next_move', 'DO released: ' || s.ref, case n when 0 then 'The containers can move now.' when 1 then '1 container can move now.' else n || ' containers can move now.' end, '/mnr-tracking/' || p_ff);
    end if;
    return;
  end if;
  if coalesce(s.on_hold, false) then return; end if;
  v_docs := public._work_person(s.tenant_id, 'documents');
  if v_docs is null then return; end if;
  if public._rks_do_block_reason(p_ff) = '' then
    insert into public.ff_told (ff_shipment_id, what, told) values (p_ff, 'customer_paid', v_docs) on conflict do nothing;
    if found and v_docs is distinct from auth.uid() then
      perform public.notify_user(s.tenant_id, v_docs, 'next_move', 'Customer has paid in full, the DO can go: ' || s.ref, case when v_in then 'The DO is with us. Release it to the CHA.' else 'The DO is not in from the line yet.' end, '/freight/' || p_ff || '?tab=lifecycle');
    end if;
  else
    -- a payment taken back, or a new unpaid invoice: the notice no longer holds, and the real one is told again
    delete from public.ff_told where ff_shipment_id = p_ff and what = 'customer_paid';
    update public.notifications set read_at = now() where tenant_id = s.tenant_id and type = 'next_move' and link = '/freight/' || p_ff || '?tab=lifecycle' and title like 'Customer has paid in full%' and read_at is null;
  end if;
  if public._line_paid_on(p_ff) is null then
    delete from public.ff_told where ff_shipment_id = p_ff and what = 'line_paid';
    update public.notifications set read_at = now() where tenant_id = s.tenant_id and type = 'next_move' and link = '/freight/' || p_ff || '?tab=lifecycle' and title like 'Line is paid%' and read_at is null;
  elsif not v_in then
    insert into public.ff_told (ff_shipment_id, what, told) values (p_ff, 'line_paid', v_docs) on conflict do nothing;
    if found and v_docs is distinct from auth.uid() then
      perform public.notify_user(s.tenant_id, v_docs, 'next_move', 'Line is paid: ' || s.ref, 'Ask the line for the DO.', '/freight/' || p_ff || '?tab=lifecycle');
    end if;
  end if;
end $function$;
revoke all on function public._tell_next_move(uuid) from public, anon, authenticated;

-- One trigger function for every place that can change the answer. It runs at the end of the save, when invoice, payment and step all stand, and a fault
-- in a notice never stops the save itself.
create or replace function public.tg_tell_next_move() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_ff uuid;
begin
  begin
    if tg_table_name = 'invoices' then v_ff := new.ff_shipment_id;
    elsif tg_table_name = 'invoice_receipts' then select i.ff_shipment_id into v_ff from public.invoices i where i.id = new.invoice_id;
    elsif tg_table_name = 'rks_credit_note_yes' then
      select a.ff_shipment_id into v_ff from public.invoices n join public.invoices a on a.id = n.against_invoice_id where n.id = case when tg_op = 'DELETE' then old.note_id else new.note_id end;
    elsif tg_table_name = 'bank_txn_links' then select d.ff_shipment_id into v_ff from public.sales_purchase_docs d where d.id = new.purchase_doc_id;
    elsif tg_table_name = 'zoho_books_docs' then select d.ff_shipment_id into v_ff from public.sales_purchase_docs d where d.tenant_id = new.tenant_id and d.zoho_bill_id = new.zoho_id and d.removed_at is null limit 1;
    else v_ff := new.ff_shipment_id; end if;
    if tg_table_name = 'ff_lifecycle_ticks' then
      if new.unticked_at is not null then
        -- a release that is taken back is forgotten, so the real one is told again
        if exists (select 1 from public.lifecycle_steps l where l.id = new.step_id and l.code = 'imp_do_release_cha') then
          delete from public.ff_told where ff_shipment_id = v_ff and what = 'do_released';
          update public.notifications set read_at = now() where tenant_id = new.tenant_id and type = 'next_move' and link = '/mnr-tracking/' || v_ff and read_at is null;
        end if;
        return null;
      end if;
    end if;
    if v_ff is not null then perform public._tell_next_move(v_ff); end if;
  exception when others then null;
  end;
  return null;
end $function$;
revoke all on function public.tg_tell_next_move() from public, anon, authenticated;
drop trigger if exists zz_tell_next_invoice on public.invoices;
create constraint trigger zz_tell_next_invoice after update of status, zoho_status, paid_at, deleted_at on public.invoices deferrable initially deferred for each row
  when (new.ff_shipment_id is not null and new.type = 'AR' and (old.status, old.zoho_status, old.paid_at, old.deleted_at) is distinct from (new.status, new.zoho_status, new.paid_at, new.deleted_at)) execute function public.tg_tell_next_move();
drop trigger if exists zz_tell_next_receipt on public.invoice_receipts;
create constraint trigger zz_tell_next_receipt after insert or update on public.invoice_receipts deferrable initially deferred for each row execute function public.tg_tell_next_move();
drop trigger if exists zz_tell_next_new_invoice on public.invoices;
create constraint trigger zz_tell_next_new_invoice after insert on public.invoices deferrable initially deferred for each row when (new.ff_shipment_id is not null and new.type = 'AR') execute function public.tg_tell_next_move();
-- an admin's yes to a credit note: rks_credit_note_yes since the joint check of round 1, do_credit_yes before it
do $c$
begin
  if to_regclass('public.rks_credit_note_yes') is not null then
    drop trigger if exists zz_tell_next_credit on public.rks_credit_note_yes;
    create constraint trigger zz_tell_next_credit after insert or delete on public.rks_credit_note_yes deferrable initially deferred for each row execute function public.tg_tell_next_move();
  end if;
  if to_regclass('public.do_credit_yes') is not null then
    drop trigger if exists zz_tell_next_credit on public.do_credit_yes;
    create constraint trigger zz_tell_next_credit after insert on public.do_credit_yes deferrable initially deferred for each row execute function public.tg_tell_next_move();
  end if;
end $c$;
drop trigger if exists zz_tell_next_bank on public.bank_txn_links;
create constraint trigger zz_tell_next_bank after insert or update of purchase_doc_id, removed_at on public.bank_txn_links deferrable initially deferred for each row when (new.purchase_doc_id is not null) execute function public.tg_tell_next_move();
drop trigger if exists zz_tell_next_bill on public.zoho_books_docs;
create constraint trigger zz_tell_next_bill after update of status on public.zoho_books_docs deferrable initially deferred for each row when (new.kind = 'bill' and (lower(new.status) = 'paid') is distinct from (lower(old.status) = 'paid')) execute function public.tg_tell_next_move();
-- a line invoice that comes in (the line is owed again), leaves, or is linked to a Zoho bill that is already paid
drop trigger if exists zz_tell_next_line_doc on public.sales_purchase_docs;
create constraint trigger zz_tell_next_line_doc after insert or update of zoho_bill_id, removed_at, kind on public.sales_purchase_docs deferrable initially deferred for each row when (new.ff_shipment_id is not null and new.kind in ('freight', 'local')) execute function public.tg_tell_next_move();
drop trigger if exists zz_tell_next_mark on public.ff_line_paid;
create constraint trigger zz_tell_next_mark after insert or update on public.ff_line_paid deferrable initially deferred for each row execute function public.tg_tell_next_move();
drop trigger if exists zz_tell_next_tick on public.ff_lifecycle_ticks;
create constraint trigger zz_tell_next_tick after insert or update of unticked_at on public.ff_lifecycle_ticks deferrable initially deferred for each row execute function public.tg_tell_next_move();

-- what is already so on the day this goes in is not news
insert into public.ff_told (ff_shipment_id, what)
select f.id, 'customer_paid' from public.ff_shipments f where public.is_rks_tenant(f.tenant_id) and f.booking_type = 'Import' and f.deleted_at is null and f.closed_at is null and public._rks_do_block_reason(f.id) = ''
union all
select t.ff_shipment_id, 'do_released' from public.ff_lifecycle_ticks t join public.lifecycle_steps l on l.id = t.step_id and l.code = 'imp_do_release_cha' where public.is_rks_tenant(t.tenant_id) and t.unticked_at is null
on conflict do nothing;

-- small changes to the live work functions
do $m$
declare b text;
begin
  b := pg_get_functiondef('public.tg_task_from_step()'::regprocedure);
  if (length(b) - length(replace(b, 'new.skipped then return new; end if;', ''))) / length('new.skipped then return new; end if;') <> 1 then raise exception '3380: tg_task_from_step has changed'; end if;
  execute replace(b, 'new.skipped then return new; end if;', 'new.skipped or public.is_rks_tenant(new.tenant_id) then return new; end if; -- 3380: no automatic tasks at RKS');

  b := pg_get_functiondef('public.work_members()'::regprocedure);
  if position('if not (public.is_admin() or public.can_write_documents()) then' in b) = 0 or position('p.status = ''Active'' order by 2' in b) = 0 then raise exception '3380: work_members has changed'; end if;
  b := replace(b, 'if not (public.is_admin() or public.can_write_documents()) then', 'if not (public.is_admin() or public.can_write_documents() or (public.is_rks_tenant(public.auth_tenant_id()) and public.can(''rb.lifecycle.view''))) then');
  -- the MD view has no list to put a passed job in
  execute replace(b, 'p.status = ''Active'' order by 2', 'p.status = ''Active'' and not (m.simple_view and public.is_rks_tenant(m.tenant_id)) order by 2');

  b := pg_get_functiondef('public.work_assign(jsonb)'::regprocedure);
  if position('if not (public.is_admin() or public.can_write_documents()) then' in b) = 0 or position('role not in (''customer'', ''agent'')) then raise' in b) = 0
     or position('coalesce(v_me, ''an Admin''), ''/work'');' in b) = 0 then raise exception '3380: work_assign has changed'; end if;
  b := replace(b, 'if not (public.is_admin() or public.can_write_documents()) then', 'if not (public.is_admin() or public.can_write_documents() or (public.is_rks_tenant(v_ten) and public.can(''rb.lifecycle.view''))) then');
  b := replace(b, 'role not in (''customer'', ''agent'')) then raise', 'role not in (''customer'', ''agent'') and (not public.is_rks_tenant(v_ten) or not simple_view and exists (select 1 from public.profiles q where q.id = v_who and q.status = ''Active''))) then raise');
  execute replace(b, 'coalesce(v_me, ''an Admin''), ''/work'');', 'coalesce(v_me, ''an Admin''), case when public.is_rks_tenant(v_ten) then ''/freight/'' || v_ff else ''/work'' end);');

  b := pg_get_functiondef('public.work_set_status(uuid,text)'::regprocedure);
  if (length(b) - length(replace(b, 'else null end where id = p_id;', ''))) / length('else null end where id = p_id;') <> 1 then raise exception '3380: work_set_status has changed'; end if;
  execute replace(b, 'else null end where id = p_id;', 'else null end where id = p_id;
  -- 3380: a job that is done or taken back no longer stands as new in the bell
  if p_status in (''Done'', ''Cancelled'') and public.is_rks_tenant(w.tenant_id) then
    update public.notifications set read_at = now() where tenant_id = w.tenant_id and user_id = w.assignee and type = ''work_assigned'' and title = ''New work: '' || w.what and link = ''/freight/'' || w.ff_shipment_id and read_at is null;
  end if;
  -- 3380: the person who passed it is told once it is done
  if p_status = ''Done'' and w.status <> ''Done'' and w.created_by is not null and w.created_by is distinct from auth.uid() and public.is_rks_tenant(w.tenant_id) then
    perform public.notify_user(w.tenant_id, w.created_by, ''work_done'', ''Done: '' || w.what, (select ref from public.ff_shipments where id = w.ff_shipment_id) || '' · by '' || coalesce((select name from public.profiles where id = auth.uid()), ''a colleague''), ''/freight/'' || w.ff_shipment_id);
  end if;');
end $m$;

-- what others passed to me, and what I passed to others: open ones, and mine done in the last 3 days
create or replace function public.rks_my_passes() returns table(id uuid, ff_id uuid, ref text, what text, note text, due_at timestamptz, to_me boolean, from_name text, to_name text, status text, created_at timestamptz, done_at timestamptz)
language sql stable security definer set search_path to 'public' as $function$
  select w.id, w.ff_shipment_id, s.ref, w.what, w.note, w.due_at, w.assignee = auth.uid(), coalesce(nullif(btrim(c.known_as), ''), w.created_by_name), coalesce(nullif(btrim(p.known_as), ''), p.name), w.status, w.created_at, w.done_at
    from public.work_items w join public.ff_shipments s on s.id = w.ff_shipment_id left join public.profiles p on p.id = w.assignee left join public.profiles c on c.id = w.created_by
   where w.tenant_id = public.auth_tenant_id() and public.is_rks_tenant(w.tenant_id) and s.deleted_at is null
     and (w.assignee = auth.uid() and w.status = 'Open' or w.created_by = auth.uid() and w.assignee is distinct from auth.uid() and (w.status = 'Open' or w.status = 'Done' and w.done_at > now() - interval '3 days'))
   order by w.due_at nulls last, w.created_at limit 200
$function$;
revoke all on function public.rks_my_passes() from public, anon;
grant execute on function public.rks_my_passes() to authenticated;
