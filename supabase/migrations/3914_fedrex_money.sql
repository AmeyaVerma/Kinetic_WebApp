-- A second run stops here and changes nothing; 3914_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3914 and signature = '(done)') then raise exception '3914 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3914 (full test, 28 Dec 2026), money:
-- 1. A saved Port in or CFS IN date can be put right or taken back, always with a reason, and the history keeps the old day, the new day and the reason.
-- 2. A tax invoice is not dated before its proforma, nor more than a year back. Storage is not counted up to a delivery date before CFS IN or more than a year ahead.
-- 3. Free days of a tariff's handling line (7 for dock destuff, 10 for the rest) are the ones a box gets at CFS IN; "Edit rates" can change them.
-- 4. Cancelling a paid invoice keeps the money as an advance of the customer, and the job order is no longer "invoiced" when nothing issued is left on it.
-- 5. The same vendor bill written another way (INV/001, INV-1) is refused; GST between 0 and 40%, due date not before the bill date.
-- 6. An invoice that was rounded down can be credited in full. 7. Days that fill themselves are India's day.
insert into public._functions_before (migration, signature, body)
select 3914, s, pg_get_functiondef(s::regprocedure) from unnest(array['public.cfs_box_guard()', 'public.cfs_container_before()', 'public._cfs_free_days(uuid,date)', 'public.cfs_save_tariff(uuid,boolean,jsonb,jsonb,jsonb,jsonb)',
  'public.cfs_issue_invoice(uuid,text,date)', 'public.cfs_save_invoice(jsonb,jsonb,jsonb)', 'public.cfs_save_note(jsonb,jsonb)', 'public.cfs_save_bill(jsonb,jsonb)', 'public.cfs_advance_before()']) s;

alter table public.cfs_containers add column date_reason text; -- carries the reason to the guard, which writes it in the history and empties it

alter table public.cfs_tariffs alter column start_date set default (now() at time zone 'Asia/Kolkata')::date;
alter table public.cfs_invoices alter column invoice_date set default (now() at time zone 'Asia/Kolkata')::date;
alter table public.cfs_bills alter column bill_date set default (now() at time zone 'Asia/Kolkata')::date;
alter table public.cfs_notes alter column note_date set default (now() at time zone 'Asia/Kolkata')::date;

-- a bill number without its punctuation, capitals and leading zeros: INV-001, inv/1 and INV001 are one number; 1/11 and 11/1 are two
create function public._cfs_no_key(p text) returns text language sql immutable set search_path to 'public' as $f$
  select coalesce((select string_agg(case when m[1] ~ '^\d' then coalesce(nullif(ltrim(m[1], '0'), ''), '0') else m[1] end, '-' order by n) from regexp_matches(lower(coalesce(p, '')), '(\d+|[a-z]+)', 'g') with ordinality x(m, n)), lower(btrim(coalesce(p, ''))))
$f$;
revoke all on function public._cfs_no_key(text) from public, anon, authenticated;

-- free days of one box: those of the handling line it is charged by, else those of the tariff
create function public._cfs_free_days(p_jo uuid, p_day date, p_size text, p_delivery text) returns int language plpgsql stable security definer set search_path to 'public' as $f$
declare j public.cfs_job_orders; own public.cfs_tariffs; std public.cfs_tariffs; v_own int; v_size text := case when p_size ~ '^4' then '4' when p_size ~ '^2' then '2' end;
begin
  select * into j from public.cfs_job_orders where id = p_jo;
  select f.* into own from public.cfs_tariffs f where f.tenant_id = j.tenant_id and f.partner_code = j.partner_code and coalesce(f.source, '') <> 'Not saved' and f.standard_for is null
     and (f.customer_id = j.customer_id or (f.customer_id is null and f.customer_name = j.customer_name))
   order by (f.start_date <= p_day) desc, case when f.start_date <= p_day then f.start_date end desc, (f.status = 'active') desc, f.version desc limit 1;
  select l.free_days into v_own from public.cfs_tariff_lines l where l.tariff_id = own.id and l.jo_type in (j.jo_type, 'Any')
     and l.delivery = case when coalesce(p_delivery, j.delivery_type) = 'destuff' then 'Dock destuff' else 'Factory destuff' end and (v_size is null or left(l.size, 1) = v_size)
   order by (l.jo_type = j.jo_type) desc, (l.cargo_type = 'General') desc, l.size limit 1;
  v_own := coalesce(v_own, own.free_days);
  if own.storage_rate is not null or exists (select 1 from public.cfs_tariff_slabs where tariff_id = own.id) or exists (select 1 from public.cfs_tariff_addons where tariff_id = own.id and code = 'storage_per_day' and rate is not null) then return v_own; end if;
  select f.* into std from public.cfs_tariffs f where f.tenant_id = j.tenant_id and f.partner_code = j.partner_code and coalesce(f.source, '') <> 'Not saved' and f.standard_for = j.jo_type
   order by (f.start_date <= p_day) desc, case when f.start_date <= p_day then f.start_date end desc, (f.status = 'active') desc, f.version desc limit 1;
  if std.id is null then return v_own; end if;
  return greatest(std.free_days, case when exists (select 1 from public.cfs_tariff_lines where tariff_id = own.id and jo_type in (j.jo_type, 'Any')) then v_own end);
end $f$;
revoke all on function public._cfs_free_days(uuid, date, text, text) from public, anon, authenticated;
create or replace function public._cfs_free_days(p_jo uuid, p_day date) returns int language sql stable security definer set search_path to 'public' as $f$ select public._cfs_free_days(p_jo, p_day, null, null) $f$;

-- a cancelled invoice: its money goes to the customer's advances, its job order can be billed again
create function public.cfs_invoice_cancelled() returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare r public.cfs_receipts; v_name text := (select name from public.profiles where id = auth.uid()); v_no text; v_kept text := ''; v_label text := case when old.status = 'draft' then coalesce(new.proforma_no, new.invoice_no) else new.invoice_no end;
begin
  for r in select * from public.cfs_receipts where invoice_id = new.id and voided_at is null order by received_on, created_at loop
    continue when r.advance_id is not null; -- paid from an advance: a cancelled invoice frees it by itself
    if new.customer_id is null and r.amount > 0 then raise exception 'Money is recorded on this invoice, and it is not linked to a customer who could keep it as an advance. Void the payment first.' using errcode = 'check_violation'; end if;
    update public.cfs_receipts set voided_at = now(), void_reason = 'Invoice ' || v_label || ' cancelled' || case when r.amount > 0 then ', money kept as an advance' else '' end where id = r.id;
    if r.amount > 0 then
      perform set_config('cfs.keep', '1', true); -- an older payment may have no advice or number: it is kept all the same
      insert into public.cfs_advances (tenant_id, kind, customer_id, customer_name, received_on, mode, reference, amount, bank_txn_id, advice_path, note)
      values (new.tenant_id, 'advance', new.customer_id, new.customer_name, r.received_on, r.mode, coalesce(nullif(btrim(r.reference), ''), 'Not recorded'), r.amount, r.bank_txn_id, r.advice_path, 'Was paid on invoice ' || v_label || ', cancelled') returning adv_no into v_no;
      perform set_config('cfs.keep', '', true);
      v_kept := v_kept || case when v_kept = '' then '' else ', ' end || to_char(r.amount, 'FM999999999990.00') || ' kept as advance ' || v_no;
    end if;
  end loop;
  if new.job_order_id is not null then
    if not exists (select 1 from public.cfs_invoices i where i.job_order_id = new.job_order_id and i.status = 'issued' and i.id <> new.id) then update public.cfs_job_orders set invoiced = false where id = new.job_order_id and invoiced; end if;
    insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, reason, by_name) values (new.tenant_id, new.job_order_id, 'invoiced', 'Invoice ' || v_label || ' cancelled' || case when v_kept = '' then '' else ': ' || v_kept end, new.cancel_reason, v_name);
  end if;
  return null;
end $f$;
revoke all on function public.cfs_invoice_cancelled() from public, anon, authenticated;
create trigger cfs_invoice_cancelled after update of status on public.cfs_invoices for each row when (new.status = 'cancelled' and old.status <> 'cancelled') execute function public.cfs_invoice_cancelled();

do $x$ declare e text[]; d text; begin
  foreach e slice 1 in array array[
    array['public.cfs_advance_before()', $a$and new.mode <> 'Cash' then raise$a$, $b$and new.mode <> 'Cash' and coalesce(current_setting('cfs.keep', true), '') <> '1' then raise$b$],
    array['public.cfs_box_guard()', $a$declare v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
$a$, $b$declare v_today date := (now() at time zone 'Asia/Kolkata')::date; v_name text;
begin
  -- 3914: a saved day changes only with a reason, and the history keeps both days
  if (old.port_in_date is not null and new.port_in_date is distinct from old.port_in_date) or (old.cfs_in_date is not null and new.cfs_in_date is distinct from old.cfs_in_date) then
    if coalesce(btrim(new.date_reason), '') = '' then raise exception 'The day is saved already. A reason is needed to correct it.' using errcode = 'check_violation'; end if;
    if new.port_in_date is null and new.cfs_in_date is not null then raise exception 'Container % is in the CFS, so its port-in date stays.', new.container_no using errcode = 'check_violation'; end if;
    if new.cfs_in_date is null and old.cfs_in_date is not null then
      if new.cfs_out_date is not null or new.empty_date is not null then raise exception 'Container % is out already: CFS IN cannot be taken back.', new.container_no using errcode = 'check_violation'; end if;
      if exists (select 1 from public.cfs_noc_rows r join public.cfs_noc n on n.id = r.noc_id where r.container_id = new.id and n.cancelled_at is null) then raise exception 'Container % is named on a NOC. Cancel that NOC first.', new.container_no using errcode = 'check_violation'; end if;
      if exists (select 1 from public.cfs_invoice_containers r join public.cfs_invoices i on i.id = r.invoice_id where r.container_id = new.id and i.status <> 'cancelled' and i.deleted_at is null) then raise exception 'Container % is on an invoice, so CFS IN cannot be taken back. Correct the date instead.', new.container_no using errcode = 'check_violation'; end if;
      new.free_days := null; new.port_out_date := null;
    end if;
    if new.cfs_in_date > new.cfs_out_date then raise exception 'CFS IN cannot be after CFS OUT (%).', to_char(new.cfs_out_date, 'DD/MM/YYYY') using errcode = 'check_violation'; end if;
    if new.port_in_date > new.cfs_in_date then raise exception 'Port in cannot be after CFS IN (%).', to_char(new.cfs_in_date, 'DD/MM/YYYY') using errcode = 'check_violation'; end if;
    if new.port_out_date < new.port_in_date or new.port_out_date > new.cfs_in_date then raise exception 'Port out (%) must lie between port in and CFS IN. Correct it too.', to_char(new.port_out_date, 'DD/MM/YYYY') using errcode = 'check_violation'; end if;
    select name into v_name from public.profiles where id = auth.uid();
    insert into public.cfs_jo_events (tenant_id, job_order_id, container_id, kind, detail, from_value, to_value, reason, by_name)
    select new.tenant_id, new.job_order_id, new.id, 'dates', new.container_no || ': ' || x.what || case when x.b is null then ' taken back' else ' corrected' end || ' (was ' || to_char(x.a, 'DD/MM/YYYY') || coalesce(', now ' || to_char(x.b, 'DD/MM/YYYY'), '') || ')', x.a::text, x.b::text, btrim(new.date_reason), v_name
      from (values ('port in', old.port_in_date, new.port_in_date), ('CFS IN', old.cfs_in_date, new.cfs_in_date)) x(what, a, b) where x.a is not null and x.b is distinct from x.a;
    update public.cfs_invoices i set needs_refresh = true where i.status = 'draft' and i.deleted_at is null and not i.needs_refresh and exists (select 1 from public.cfs_invoice_containers r where r.invoice_id = i.id and r.container_id = new.id);
  end if;
  new.date_reason := null;
$b$],
    array['public.cfs_container_before()', $a$public._cfs_free_days(new.job_order_id, new.cfs_in_date)$a$, $b$public._cfs_free_days(new.job_order_id, new.cfs_in_date, new.size, new.delivery_type)$b$],
    array['public.cfs_save_tariff(uuid,boolean,jsonb,jsonb,jsonb,jsonb)', $a$set rate = x.rate from _tl x$a$, $b$set rate = x.rate, free_days = x.free_days from _tl x$b$],
    array['public.cfs_save_tariff(uuid,boolean,jsonb,jsonb,jsonb,jsonb)', $a$and l.rate is distinct from x.rate;$a$, $b$and (l.rate, l.free_days) is distinct from (x.rate, x.free_days);$b$],
    array['public.cfs_issue_invoice(uuid,text,date)', $a$  if length(v_no) > 16 then$a$, $b$  if v_date < inv.invoice_date then raise exception 'The tax invoice date cannot be before the proforma date (%).', to_char(inv.invoice_date, 'DD/MM/YYYY'); end if;
  if v_date < td - 366 then raise exception 'The tax invoice date % is more than a year back.', to_char(v_date, 'DD/MM/YYYY'); end if;
  if length(v_no) > 16 then$b$],
    array['public.cfs_save_invoice(jsonb,jsonb,jsonb)', $a$then raise exception 'The invoice has no lines.'; end if;$a$, $b$then raise exception 'The invoice has no lines.'; end if;
  -- 3914: storage is counted up to the delivery date
  if nullif(p_invoice->>'delivery_date', '')::date > (now() at time zone 'Asia/Kolkata')::date + 366 then raise exception 'The expected delivery date is more than a year ahead.'; end if;
  select c.container_no || ' came in on ' || to_char(c.cfs_in_date, 'DD/MM/YYYY') into m from jsonb_array_elements(coalesce(p_containers, '[]')) x join public.cfs_containers c on c.id = nullif(x->>'container_id', '')::uuid
   where c.tenant_id = t and c.cfs_out_date is null and c.cfs_in_date > nullif(p_invoice->>'delivery_date', '')::date limit 1;
  if m is not null then raise exception 'The expected delivery date is before CFS IN: %.', m; end if;$b$],
    array['public.cfs_save_note(jsonb,jsonb)', $a$if v_other + v_tot > inv.total then$a$, $b$if v_other + v_tot > greatest(inv.total, inv.total - inv.round_off) then$b$],
    array['public.cfs_save_bill(jsonb,jsonb)', $a$  if v_name is null then raise exception 'Pick the vendor.'; end if;$a$, $b$  if v_name is null then raise exception 'Pick the vendor.'; end if;
  if (p_bill->>'bill_date')::date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The bill date cannot be in the future.'; end if;
  if nullif(p_bill->>'due_date', '')::date < (p_bill->>'bill_date')::date then raise exception 'The due date cannot be before the bill date.'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) x where coalesce((x->>'gst_rate')::numeric, 18) not between 0 and 40) then raise exception 'GST must be between 0 and 40%%.'; end if;
  select b.bill_no into st from public.cfs_bills b where b.tenant_id = t and b.id is distinct from v_id and (b.vendor_id = vd.id or lower(btrim(b.vendor_name)) = lower(btrim(v_name))) and public._cfs_no_key(b.bill_no) = public._cfs_no_key(p_bill->>'bill_no') limit 1;
  if found then raise exception '% already has bill %.', v_name, st; end if;$b$]] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3914: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (3914, '(done)', 'select 1');
