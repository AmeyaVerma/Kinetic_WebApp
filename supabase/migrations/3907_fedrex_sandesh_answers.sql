-- A second run stops here and changes nothing; 3907_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3907 and signature = '(done)') then raise exception '3907 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3907 (Sandesh's answers, 27 Dec 2026):
--  1. no charge is mandatory; a charge ticked mandatory comes on every new proforma by itself and may still be taken off (waived);
--  2. a proforma counts storage up to the expected delivery date; a box that leaves later needs a second invoice for the extra days before the gate opens;
--  3. a proforma is approved before it goes to the customer; saving it again takes the approval away;
--  4. tariffs: rates of the running version can be edited; storage per day by day slabs; a standard rate for 20 and for 40 ft on the charge;
--  5. CFS IN: port out date, trailer number, condition of the box; blank free days are taken from the customer's tariff;
--  6. notices at 30, 60 and 90 days; terminal NSDT; the customs code of DRT; a tax invoice series per CFS, one for credit and one for debit notes.
insert into public._functions_before (migration, signature, body)
select 3907, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.cfs_save_invoice(jsonb, jsonb, jsonb)', 'public.cfs_issue_invoice(uuid, text, date)', 'public.cfs_invoice_before()', 'public._cfs_out_missing(public.cfs_containers, date)', 'public.cfs_container_before()', 'public.cfs_box_guard()']) x;

alter table public.cfs_invoices add column delivery_date date, add column approved_at timestamptz, add column approved_by_name text, add column approve_note text;
alter table public.cfs_containers add column port_out_date date, add column trailer_no text, add column condition_remark text;
alter table public.cfs_charges add column default_rate40 numeric check (default_rate40 >= 0);
alter table public.cfs_tariffs add column storage_from text not null default 'after_free' check (storage_from in ('after_free', 'day_one')), add column edited_at timestamptz, add column edited_by_name text;
alter table public.cfs_jo_steps drop constraint cfs_jo_steps_step_check, add constraint cfs_jo_steps_step_check check (step between 1 and 20);

create table public.cfs_tariff_slabs (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), tariff_id uuid not null references public.cfs_tariffs(id),
  day_from int not null check (day_from >= 1), day_to int check (day_to >= day_from), rate20 numeric check (rate20 >= 0), rate40 numeric check (rate40 >= 0), unique (tariff_id, day_from)
);
select public.cfs_wire_any('cfs_tariff_slabs', 'cfs.tariffs.use', array['cfs.tariffs.view', 'cfs.invoices.view']);
create table public.cfs_notices (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), container_id uuid not null references public.cfs_containers(id), job_order_id uuid not null references public.cfs_job_orders(id),
  stage int not null check (stage in (30, 60, 90)), sent_on date not null, sent_to text not null check (btrim(sent_to) <> ''), note text,
  created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(), unique (container_id, stage)
);
create index cfs_notices_jo on public.cfs_notices (job_order_id);
select public.cfs_wire_any('cfs_notices', 'cfs.docs.use', array['cfs.incfs.view', 'cfs.docs.view', 'cfs.jo.view']);

do $x$ declare e text[]; d text; begin
  foreach e slice 1 in array array[
    array['public.cfs_save_invoice(jsonb, jsonb, jsonb)', $a$  if v_jo is not null then
    for m in select c.name from public.cfs_charges c where c.tenant_id = t and c.mandatory and c.active
             and not exists (select 1 from jsonb_array_elements(p_lines) x where x->>'charge_code' = c.code) loop
      raise exception 'The mandatory charge % must be on the invoice.', m;
    end loop;
  end if;
$a$, $b$$b$],
    array['public.cfs_save_invoice(jsonb, jsonb, jsonb)', $a$set branch_id = nullif(p_invoice->>'branch_id', '')::uuid where$a$, $b$set branch_id = nullif(p_invoice->>'branch_id', '')::uuid, delivery_date = nullif(p_invoice->>'delivery_date', '')::date,
    approved_at = null, approved_by_name = null, approve_note = null where$b$],
    array['public.cfs_issue_invoice(uuid, text, date)', $a$  v_no := coalesce($a$, $b$  if inv.approved_at is null and coalesce((select value from public.cfs_config where tenant_id = t and key = 'proforma_approval'), 'on') <> 'off' then
    raise exception 'This proforma is not approved yet.' using errcode = 'check_violation'; end if;
  v_no := coalesce($b$],
    array['public.cfs_invoice_before()', $a$    new.status := 'draft';
$a$, $b$    new.status := 'draft'; new.approved_at := null; new.approved_by_name := null; new.approve_note := null;
$b$],
    array['public.cfs_invoice_before()', $a$  if tg_op = 'UPDATE' then
$a$, $b$  if tg_op = 'UPDATE' then
    if (new.approved_at, new.approved_by_name, new.approve_note) is distinct from (old.approved_at, old.approved_by_name, old.approve_note) and coalesce(current_setting('cfs.inv_rpc', true), '') <> '1' then raise exception 'A proforma is approved only through the Approve step.'; end if;
$b$],
    array['public._cfs_out_missing(public.cfs_containers, date)', $a$n_open int; cfg jsonb;$a$, $b$n_open int; cfg jsonb; v_to date; v_free int := coalesce(c.free_days, 0); v_more int;$b$],
    array['public._cfs_out_missing(public.cfs_containers, date)', $a$' not paid in full)'); end if;
$a$, $b$' not paid in full)'); end if;
    -- 3907: storage is billed up to the expected delivery date; a box that leaves later owes the days after it
    select coalesce(max(ic.storage_to), c.cfs_in_date - 1) into v_to from public.cfs_invoice_containers ic join public.cfs_invoices i on i.id = ic.invoice_id where ic.container_id = c.id and i.status <> 'cancelled' and i.deleted_at is null having count(*) > 0;
    v_more := greatest(0, p_out - c.cfs_in_date + 1 - v_free) - greatest(0, v_to - c.cfs_in_date + 1 - v_free);
    if v_to is not null and v_more > 0 then miss := array_append(miss, 'an invoice for ' || v_more || ' more ' || case when v_more = 1 then 'day' else 'days' end || ' of storage'); end if;
$b$],
    array['public.cfs_container_before()', $a$  if new.rms then$a$, $b$  new.trailer_no := nullif(upper(regexp_replace(coalesce(new.trailer_no, ''), '[^A-Za-z0-9]', '', 'g')), ''); new.condition_remark := nullif(btrim(new.condition_remark), '');
  if tg_op = 'UPDATE' and old.cfs_in_date is null and new.cfs_in_date is not null then new.port_out_date := coalesce(new.port_out_date, new.cfs_in_date); end if;
  -- blank free days: those of the customer's tariff on the day of CFS IN
  if new.cfs_in_date is not null and new.cfs_out_date is null and new.free_days is null then
      select f.free_days into new.free_days from public.cfs_job_orders j join public.cfs_tariffs f on f.tenant_id = j.tenant_id and f.partner_code = j.partner_code and coalesce(f.source, '') <> 'Not saved'
         and (f.customer_id = j.customer_id or (f.customer_id is null and f.customer_name = j.customer_name)) where j.id = new.job_order_id
       order by (f.start_date <= new.cfs_in_date) desc, case when f.start_date <= new.cfs_in_date then f.start_date end desc, (f.status = 'active') desc, f.version desc limit 1;
  end if;
  if new.rms then$b$],
    array['public.cfs_box_guard()', $a$  if new.lot_id is distinct$a$, $b$  if new.port_out_date is distinct from old.port_out_date and new.port_out_date is not null then
    if new.port_out_date > v_today then raise exception 'The port out date cannot be in the future.' using errcode = 'check_violation'; end if;
    if new.port_out_date < new.port_in_date then raise exception 'Port out cannot be before port in (%).', to_char(new.port_in_date, 'DD/MM/YYYY') using errcode = 'check_violation'; end if;
    if new.port_out_date > new.cfs_in_date then raise exception 'Port out cannot be after CFS IN (%).', to_char(new.cfs_in_date, 'DD/MM/YYYY') using errcode = 'check_violation'; end if;
  end if;
  if new.lot_id is distinct$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3907: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

-- approve a proforma, or send it back with a reason
create function public.cfs_decide_proforma(p_id uuid, p_ok boolean, p_note text default null) returns void language plpgsql security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); i public.cfs_invoices; v_name text := (select name from public.profiles where id = auth.uid()); v_note text := nullif(btrim(p_note), '');
begin
  if not coalesce(public.cfs_ok(t, 'cfs.approvals.use'), false) then raise exception 'Only someone holding the approvals tick can approve a proforma.' using errcode = 'insufficient_privilege'; end if;
  select * into i from public.cfs_invoices where id = p_id and tenant_id = t and status = 'draft' and deleted_at is null for update;
  if not found then raise exception 'Only a proforma can be approved.'; end if;
  if p_ok is null then raise exception 'Approve it or send it back.'; end if;
  if p_ok and i.approved_at is not null then raise exception 'This proforma is approved already.'; end if;
  if not p_ok and v_note is null then raise exception 'A reason is needed to send a proforma back.'; end if;
  perform set_config('cfs.inv_rpc', '1', true);
  update public.cfs_invoices set approved_at = case when p_ok then now() end, approved_by_name = v_name, approve_note = case when not p_ok then v_note end where id = p_id;
  perform set_config('cfs.inv_rpc', '', true);
  if i.job_order_id is not null then insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, reason, by_name)
    values (t, i.job_order_id, 'proforma', 'Proforma ' || coalesce(i.proforma_no, i.invoice_no) || case when p_ok then ' approved' else ' sent back' end, v_note, v_name); end if;
end $f$;

-- a tariff is saved whole or not at all: p_new false changes the running version (invoices already made keep their own rates), true makes the next version
create function public.cfs_save_tariff(p_from uuid, p_new boolean, p_head jsonb, p_lines jsonb, p_addons jsonb, p_slabs jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); o public.cfs_tariffs; v_id uuid; v_start date := nullif(p_head->>'start_date', '')::date; v_name text := (select name from public.profiles where id = auth.uid()); r record; want int := 1; v_priced boolean;
begin
  if not coalesce(public.cfs_ok(t, 'cfs.tariffs.use'), false) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  select * into o from public.cfs_tariffs where id = p_from and tenant_id = t for update;
  if not found or o.status <> 'active' or o.source = 'Not saved' then raise exception 'Only the running version of a tariff can be changed.'; end if;
  if o.edited_at is distinct from nullif(p_head->>'edited_at', '')::timestamptz then raise exception 'This tariff was changed by someone else in the meantime. Open it again.'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'The tariff has no handling rates.'; end if;
  for r in select * from jsonb_to_recordset(coalesce(p_slabs, '[]')) x(day_from int, day_to int, rate20 numeric, rate40 numeric) order by day_from loop
    if want is null or r.day_from is distinct from want or r.day_to < r.day_from then raise exception 'The storage slabs must follow on from day 1 without a gap, and only the last one is open.'; end if;
    if r.rate20 is null and r.rate40 is null then raise exception 'A storage slab has no rate.'; end if;
    want := r.day_to + 1;
  end loop;
  if jsonb_array_length(coalesce(p_slabs, '[]')) > 0 and want is not null then raise exception 'The last storage slab must be open (no last day).'; end if;
  if exists (select 1 from jsonb_to_recordset(p_lines || coalesce(p_addons, '[]')) x(rate numeric) where rate < 0) then raise exception 'A rate cannot be below zero.'; end if;
  if p_new then
    v_priced := exists (select 1 from public.cfs_tariff_lines where tariff_id = o.id and rate is not null) or exists (select 1 from public.cfs_tariff_addons where tariff_id = o.id and rate is not null);
    if v_start is null or v_start < o.start_date or (v_start = o.start_date and v_priced) then raise exception 'The new version must start after the current one (%).', to_char(o.start_date, 'DD/MM/YYYY'); end if;
    update public.cfs_tariffs set status = 'old' where id = o.id;
    insert into public.cfs_tariffs (tenant_id, customer_id, customer_name, partner_code, name, version, start_date, notes, source) values (t, o.customer_id, o.customer_name, o.partner_code, o.name, o.version + 1, v_start, o.notes, 'New version of v' || o.version) returning id into v_id;
  else v_id := o.id; end if;
  update public.cfs_tariffs set free_days = nullif(p_head->>'free_days', '')::int, storage_rate = nullif(p_head->>'storage_rate', '')::numeric, storage_from = coalesce(nullif(p_head->>'storage_from', ''), 'after_free'),
    edited_at = case when p_new then null else clock_timestamp() end, edited_by_name = case when p_new then null else v_name end where id = v_id;
  -- only what differs is written, so the history shows the rates that changed
  create temp table if not exists _tl (cargo_type text, delivery text, jo_type text, size text, item_name text, rate numeric, free_days int) on commit drop;
  create temp table if not exists _ta (code text, label text, size text, unit text, rate numeric, multiplier numeric) on commit drop;
  truncate _tl, _ta;
  insert into _tl select cargo_type, delivery, jo_type, size, item_name, rate, free_days from jsonb_to_recordset(p_lines) x(cargo_type text, delivery text, jo_type text, size text, item_name text, rate numeric, free_days int);
  insert into _ta select code, label, nullif(size, ''), unit, rate, multiplier from jsonb_to_recordset(coalesce(p_addons, '[]')) x(code text, label text, size text, unit text, rate numeric, multiplier numeric);
  if exists (select 1 from _ta group by code, size having count(*) > 1) or exists (select 1 from _tl group by cargo_type, delivery, jo_type, size having count(*) > 1) then raise exception 'The same charge is on the tariff twice.'; end if;
  delete from public.cfs_tariff_lines l where tariff_id = v_id and not exists (select 1 from _tl x where (x.cargo_type, x.delivery, x.jo_type, x.size) is not distinct from (l.cargo_type, l.delivery, l.jo_type, l.size));
  update public.cfs_tariff_lines l set rate = x.rate from _tl x where l.tariff_id = v_id and (x.cargo_type, x.delivery, x.jo_type, x.size) is not distinct from (l.cargo_type, l.delivery, l.jo_type, l.size) and l.rate is distinct from x.rate;
  insert into public.cfs_tariff_lines (tenant_id, tariff_id, cargo_type, delivery, jo_type, size, item_name, rate, free_days) select t, v_id, x.cargo_type, x.delivery, x.jo_type, x.size, coalesce(x.item_name, 'Handling'), x.rate, x.free_days from _tl x
    where not exists (select 1 from public.cfs_tariff_lines l where l.tariff_id = v_id and (x.cargo_type, x.delivery, x.jo_type, x.size) is not distinct from (l.cargo_type, l.delivery, l.jo_type, l.size));
  delete from public.cfs_tariff_addons a where tariff_id = v_id and not exists (select 1 from _ta x where (x.code, x.size) is not distinct from (a.code, a.size));
  update public.cfs_tariff_addons a set rate = x.rate from _ta x where a.tariff_id = v_id and (x.code, x.size) is not distinct from (a.code, a.size) and a.rate is distinct from x.rate;
  insert into public.cfs_tariff_addons (tenant_id, tariff_id, code, label, size, unit, rate, multiplier) select t, v_id, x.code, x.label, x.size, x.unit, x.rate, x.multiplier from _ta x
    where not exists (select 1 from public.cfs_tariff_addons a where a.tariff_id = v_id and (x.code, x.size) is not distinct from (a.code, a.size));
  delete from public.cfs_tariff_slabs s where tariff_id = v_id and not exists (select 1 from jsonb_to_recordset(coalesce(p_slabs, '[]')) x(day_from int, day_to int, rate20 numeric, rate40 numeric)
    where (x.day_from, x.day_to, x.rate20, x.rate40) is not distinct from (s.day_from, s.day_to, s.rate20, s.rate40));
  insert into public.cfs_tariff_slabs (tenant_id, tariff_id, day_from, day_to, rate20, rate40) select t, v_id, x.day_from, x.day_to, x.rate20, x.rate40 from jsonb_to_recordset(coalesce(p_slabs, '[]')) x(day_from int, day_to int, rate20 numeric, rate40 numeric)
    where not exists (select 1 from public.cfs_tariff_slabs s where s.tariff_id = v_id and s.day_from = x.day_from);
  return v_id;
end $f$;
revoke all on function public.cfs_decide_proforma(uuid, boolean, text), public.cfs_save_tariff(uuid, boolean, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.cfs_decide_proforma(uuid, boolean, text), public.cfs_save_tariff(uuid, boolean, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- settings and lists; what each one was is kept for the undo
do $d$ declare r record; begin
  for r in select id, name from public.cfs_charges where mandatory and public.is_fedrex_tenant(tenant_id) loop
    insert into public._functions_before (migration, signature, body) values (3907, '(mandatory ' || r.id || ')', format('update public.cfs_charges set mandatory = true where id = %L', r.id));
    update public.cfs_charges set mandatory = false where id = r.id;
  end loop;
  for r in select c.id, c.value, n.now from public.cfs_config c join (values ('inv_pattern_mswc', 'FTM/26-27/0885', 'FTMSW/26-27/0001'), ('inv_pattern_drt', 'FTM/26-27/0885', 'FTDRT/26-27/0001'),
      ('cn_pattern_mswc', 'FED/CN/MSW26-27/0001', 'FCN/26-27/0001'), ('cn_pattern_drt', 'FED/CN/DRT26-27/0001', 'FCN/26-27/0001'), ('dn_pattern_mswc', 'FED/DN/MSW26-27/0001', 'FDN/26-27/0001'), ('dn_pattern_drt', 'FED/DN/DRT26-27/0001', 'FDN/26-27/0001')) n(key, was, now)
      on n.key = c.key and n.was = c.value where public.is_fedrex_tenant(c.tenant_id) loop
    insert into public._functions_before (migration, signature, body) values (3907, '(number ' || r.id || ')', format('update public.cfs_config set value = %L where id = %L and value = %L', r.value, r.id, r.now));
    update public.cfs_config set value = r.now, updated_at = now() where id = r.id;
  end loop;
  for r in select id from public.cfs_partners where code = 'DRT' and nullif(btrim(edi_code), '') is null and public.is_fedrex_tenant(tenant_id) loop
    insert into public._functions_before (migration, signature, body) values (3907, '(customs code ' || r.id || ')', format('update public.cfs_partners set edi_code = null where id = %L and edi_code = %L', r.id, 'INNSA1CON1'));
    update public.cfs_partners set edi_code = 'INNSA1CON1' where id = r.id;
  end loop;
  -- boxes in the CFS whose free days were left blank counted none; they take those of the tariff now
  for r in select id from public.cfs_containers where cfs_in_date is not null and cfs_out_date is null and free_days is null loop
    update public.cfs_containers set free_days = null where id = r.id; -- the trigger fills them
    insert into public._functions_before (migration, signature, body) select 3907, '(free days ' || r.id || ')', format('update public.cfs_containers set free_days = null where id = %L and cfs_out_date is null and free_days = %s', r.id, free_days) from public.cfs_containers where id = r.id and free_days is not null;
  end loop;
  insert into public.cfs_lookups (tenant_id, kind, name, sort) select distinct tenant_id, 'port', 'NSDT', 60 from public.cfs_partners where public.is_fedrex_tenant(tenant_id) on conflict (tenant_id, kind, name) do update set active = true;
end $d$;
insert into public._functions_before (migration, signature, body) values (3907, '(done)', 'select 1');
notify pgrst, 'reload schema';
