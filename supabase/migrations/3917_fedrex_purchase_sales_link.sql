-- A second run stops here and changes nothing; 3917_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3917 and signature = '(done)') then raise exception '3917 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3917 (Siddharth, 30 Dec 2026: "use the purchase linking and sales and syncing between them system from rks for fedrex as well"):
-- 1. cfs_bill_sales: which purchase bill belongs to which sales invoice. Made by the database when it is plain: the job order has one sales invoice, or the bill
--    names containers that are on it. Anyone with the rights can link or unlink; an unlinked pair is not linked again by itself.
-- 2. Linking a bill that has no job order puts it on the job order of the sales invoice.
-- 3. A job order is closed only when it has a purchase bill and none waits for approval (Siddharth on RKS, the same day: "how can you close a booking that is not invoiced for its purchase").
-- No amount is changed anywhere. RKS and Kinetic have their own tables and functions; nothing of theirs is touched.
insert into public._functions_before (migration, signature, body) select 3917, s, pg_get_functiondef(s::regprocedure) from unnest(array['public.cfs_jo_a_close_guard()']) s;

create table public.cfs_bill_sales (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  bill_id uuid not null references public.cfs_bills(id) on delete cascade,
  invoice_id uuid not null references public.cfs_invoices(id) on delete cascade,
  auto boolean not null default false,       -- linked by the database
  off boolean not null default false,        -- unlinked by a person: stays so
  by_name text, at timestamptz not null default now(),
  primary key (bill_id, invoice_id));
create index cfs_bill_sales_invoice on public.cfs_bill_sales (invoice_id) where not off;
create index cfs_bill_sales_tenant on public.cfs_bill_sales (tenant_id);
alter table public.cfs_bill_sales enable row level security;
revoke all on public.cfs_bill_sales from public, anon, authenticated;

-- the plain links of one job order
create function public._cfs_bill_sales_auto(p_jo uuid) returns void language plpgsql security definer set search_path to 'public' as $f$
begin
  if p_jo is null then return; end if;
  -- a bill moved to another job order, or an invoice no longer there: its link goes with it
  delete from public.cfs_bill_sales s using public.cfs_bills b, public.cfs_invoices i
   where s.bill_id = b.id and s.invoice_id = i.id and (b.job_order_id = p_jo or i.job_order_id = p_jo) and (b.job_order_id is distinct from i.job_order_id or i.deleted_at is not null or i.status = 'cancelled');
  insert into public.cfs_bill_sales (tenant_id, bill_id, invoice_id, auto)
  select b.tenant_id, b.id, i.id, true from public.cfs_bills b join public.cfs_invoices i on i.job_order_id = b.job_order_id and i.tenant_id = b.tenant_id and i.deleted_at is null and i.status <> 'cancelled'
   where b.job_order_id = p_jo and b.status <> 'rejected' and not exists (select 1 from public.cfs_bill_sales s where s.bill_id = b.id)
     and ((select count(*) from public.cfs_invoices o where o.job_order_id = p_jo and o.deleted_at is null and o.status <> 'cancelled') = 1
       or exists (select 1 from public.cfs_bill_lines l join public.cfs_invoice_containers c on c.invoice_id = i.id and (c.container_id = l.container_id or c.container_no = l.container_no) where l.bill_id = b.id and l.container_no is not null))
  on conflict do nothing;
end $f$;

-- after everything of a save is in: the lines and the containers come after the bill and the invoice
create function public.cfs_bill_sales_sync() returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin
  if tg_table_name = 'cfs_invoice_containers' then perform public._cfs_bill_sales_auto((select job_order_id from public.cfs_invoices where id = new.invoice_id)); return null; end if;
  if tg_op = 'UPDATE' and old.job_order_id is distinct from new.job_order_id then perform public._cfs_bill_sales_auto(old.job_order_id); end if;
  if new.job_order_id is null and tg_op = 'UPDATE' and old.job_order_id is not null and tg_table_name = 'cfs_bills' then delete from public.cfs_bill_sales where bill_id = new.id; end if;
  perform public._cfs_bill_sales_auto(new.job_order_id);
  return null;
end $f$;
create constraint trigger cfs_bill_sales_sync after insert or update of job_order_id, status on public.cfs_bills deferrable initially deferred for each row execute function public.cfs_bill_sales_sync();
create constraint trigger cfs_bill_sales_sync after insert or update of job_order_id, status, deleted_at on public.cfs_invoices deferrable initially deferred for each row execute function public.cfs_bill_sales_sync();
create constraint trigger cfs_bill_sales_sync after insert on public.cfs_invoice_containers deferrable initially deferred for each row execute function public.cfs_bill_sales_sync();

-- bills and sales invoices side by side: of one sales invoice, of one bill, or all. Only for those who may see purchase bills.
create function public.cfs_bill_links(p_invoice uuid default null, p_bill uuid default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id();
begin
  if not (public.cfs_ok(t, 'cfs.bills.view') or public._cfs_is_approver()) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('bill_id', b.id, 'bill_no', b.bill_no, 'bill_date', b.bill_date, 'vendor', b.vendor_name, 'subtotal', b.subtotal, 'total', b.total, 'status', b.status, 'paid_amount', b.paid_amount, 'net_payable', b.net_payable, 'tds_amount', b.tds_amount, 'due_date', b.due_date,
      'invoice_id', i.id, 'invoice_no', case when i.status = 'draft' then coalesce(i.proforma_no, i.invoice_no) else i.invoice_no end, 'invoice_status', i.status, 'customer', i.customer_name, 'invoice_total', i.total, 'auto', s.auto, 'by', s.by_name, 'at', s.at,
      'shared', (select count(*) from public.cfs_bill_sales o where o.bill_id = b.id and not o.off),
      'files', coalesce((select jsonb_agg(jsonb_build_object('name', f.file_name, 'path', f.storage_path, 'kind', f.kind) order by f.at) from public.cfs_bill_files f where f.bill_id = b.id and f.removed_at is null and f.kind <> 'Payment advice'), '[]'::jsonb),
      'lines', coalesce((select jsonb_agg(jsonb_build_object('code', l.charge_code, 'name', l.description, 'box', l.container_no, 'qty', l.qty, 'rate', l.rate, 'amount', l.amount) order by l.sr) from public.cfs_bill_lines l where l.bill_id = b.id), '[]'::jsonb)) order by b.bill_date, b.bill_no)
    from public.cfs_bill_sales s join public.cfs_bills b on b.id = s.bill_id join public.cfs_invoices i on i.id = s.invoice_id
   where s.tenant_id = t and not s.off and b.status <> 'rejected' and (p_invoice is null or s.invoice_id = p_invoice) and (p_bill is null or s.bill_id = p_bill)), '[]'::jsonb);
end $f$;

-- what can be linked: to a sales invoice, or to a bill. The same job order first; bills with no job order after it.
create function public.cfs_bill_link_choices(p_invoice uuid default null, p_bill uuid default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); j uuid;
begin
  if not public.cfs_ok(t, 'cfs.bills.view') then return '[]'::jsonb; end if;
  if p_invoice is not null then
    select job_order_id into j from public.cfs_invoices where id = p_invoice and tenant_id = t;
    return coalesce((select jsonb_agg(x.o order by x.first desc, x.d desc) from (select jsonb_build_object('id', b.id, 'no', b.bill_no, 'date', b.bill_date, 'who', b.vendor_name, 'total', b.total, 'same_job', b.job_order_id is not null) o, b.job_order_id is not null first, b.bill_date d
      from public.cfs_bills b where b.tenant_id = t and b.status <> 'rejected' and (b.job_order_id = j or b.job_order_id is null) and not exists (select 1 from public.cfs_bill_sales s where s.bill_id = b.id and s.invoice_id = p_invoice and not s.off) order by 2 desc, 3 desc limit 200) x), '[]'::jsonb);
  end if;
  select job_order_id into j from public.cfs_bills where id = p_bill and tenant_id = t;
  return coalesce((select jsonb_agg(x.o order by x.d desc) from (select jsonb_build_object('id', i.id, 'no', case when i.status = 'draft' then coalesce(i.proforma_no, i.invoice_no) else i.invoice_no end, 'date', i.invoice_date, 'who', i.customer_name, 'total', i.total, 'same_job', j is not null) o, i.invoice_date d
    from public.cfs_invoices i where i.tenant_id = t and i.deleted_at is null and i.status <> 'cancelled' and i.job_order_id is not null and (j is null or i.job_order_id = j) and not exists (select 1 from public.cfs_bill_sales s where s.bill_id = p_bill and s.invoice_id = i.id and not s.off) order by 2 desc limit 200) x), '[]'::jsonb);
end $f$;

create function public.cfs_bill_link_set(p_bill uuid, p_invoice uuid, p_on boolean) returns text language plpgsql security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); b public.cfs_bills; i public.cfs_invoices; me text; no text; said text := '';
begin
  if not (public.cfs_ok(t, 'cfs.bills.view') and (public.cfs_ok(t, 'cfs.bills.use') or public.cfs_ok(t, 'cfs.invoices.use'))) then raise exception 'You may not link purchase bills.' using errcode = 'insufficient_privilege'; end if;
  select * into b from public.cfs_bills where id = p_bill and tenant_id = t for update;
  select * into i from public.cfs_invoices where id = p_invoice and tenant_id = t;
  if b.id is null or i.id is null then raise exception 'The bill or the sales invoice was not found.'; end if;
  if exists (select 1 from public.cfs_job_orders o where o.id in (b.job_order_id, i.job_order_id) and o.closed) then raise exception 'This job order is closed: nothing on it can be changed. An Admin can reopen it with a reason.'; end if;
  select name into me from public.profiles where id = auth.uid();
  no := case when i.status = 'draft' then coalesce(i.proforma_no, i.invoice_no) else i.invoice_no end;
  if p_on then
    if b.status = 'rejected' then raise exception 'Bill % is rejected.', b.bill_no; end if;
    if i.deleted_at is not null or i.status = 'cancelled' then raise exception 'Sales invoice % is cancelled.', no; end if;
    if i.job_order_id is null then raise exception 'Sales invoice % has no job order.', no; end if;
    if b.job_order_id is not null and b.job_order_id <> i.job_order_id then raise exception 'Bill % is on another job order (%).', b.bill_no, (select jo_no from public.cfs_job_orders where id = b.job_order_id); end if;
    insert into public.cfs_bill_sales (tenant_id, bill_id, invoice_id, by_name) values (t, b.id, i.id, me)
      on conflict (bill_id, invoice_id) do update set off = false, auto = false, by_name = excluded.by_name, at = now();
    if b.job_order_id is null then
      update public.cfs_bills set job_order_id = i.job_order_id, partner_code = coalesce(partner_code, i.partner_code), updated_at = now() where id = b.id;
      said := format(' It is on job order %s now.', (select jo_no from public.cfs_job_orders where id = i.job_order_id));
    end if;
    return format('Bill %s is linked to %s.%s', b.bill_no, no, said);
  end if;
  insert into public.cfs_bill_sales (tenant_id, bill_id, invoice_id, off, by_name) values (t, b.id, i.id, true, me)
    on conflict (bill_id, invoice_id) do update set off = true, auto = false, by_name = excluded.by_name, at = now();
  return format('Bill %s is no longer linked to %s.', b.bill_no, no);
end $f$;

-- what is still missing on the other side. For Home, the bell and the lists.
create function public.cfs_link_gaps() returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id();
begin
  if not public.cfs_ok(t, 'cfs.bills.view') then return jsonb_build_object('no_sale', '[]'::jsonb, 'no_bill', '[]'::jsonb); end if;
  return jsonb_build_object(
    'no_sale', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'jo', b.job_order_id, 'cfs', b.partner_code) order by b.bill_date) from public.cfs_bills b where b.tenant_id = t and b.status <> 'rejected' and b.job_order_id is not null
      and not exists (select 1 from public.cfs_invoices i where i.job_order_id = b.job_order_id and i.deleted_at is null and i.status <> 'cancelled')), '[]'::jsonb),
    'no_bill', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'jo', i.job_order_id, 'cfs', i.partner_code) order by i.invoice_date) from public.cfs_invoices i where i.tenant_id = t and i.deleted_at is null and i.status = 'issued' and i.job_order_id is not null
      and not exists (select 1 from public.cfs_bills b where b.job_order_id = i.job_order_id and b.status <> 'rejected')), '[]'::jsonb));
end $f$;

do $edit$ declare d text := pg_get_functiondef('public.cfs_jo_a_close_guard()'::regprocedure); a text := '    new.closed_at := now(); new.closed_by := auth.uid();'; n text;
begin
  n := replace(d, a, $x$    if not exists (select 1 from public.cfs_bills b where b.job_order_id = old.id and b.status <> 'rejected') then
      raise exception 'Close the job only after its purchase bill is entered. There is none on it yet.' using errcode = 'check_violation';
    end if;
    if exists (select 1 from public.cfs_bills b where b.job_order_id = old.id and b.status = 'entered') then
      raise exception 'Close the job only after its purchase bills are approved. One still waits.' using errcode = 'check_violation';
    end if;
$x$ || a);
  if n = d then raise exception 'cfs_jo_a_close_guard is not as expected. Nothing was changed.'; end if;
  execute n;
end $edit$;

revoke all on function public._cfs_bill_sales_auto(uuid), public.cfs_bill_sales_sync(), public.cfs_bill_links(uuid, uuid), public.cfs_bill_link_choices(uuid, uuid), public.cfs_bill_link_set(uuid, uuid, boolean), public.cfs_link_gaps() from public, anon, authenticated;
grant execute on function public.cfs_bill_links(uuid, uuid), public.cfs_bill_link_choices(uuid, uuid), public.cfs_bill_link_set(uuid, uuid, boolean), public.cfs_link_gaps() to authenticated;

-- the bills already there
do $now$ declare j uuid; begin for j in select distinct job_order_id from public.cfs_bills where job_order_id is not null loop perform public._cfs_bill_sales_auto(j); end loop; end $now$;
insert into public._functions_before (migration, signature, body) values (3917, '(done)', '');
