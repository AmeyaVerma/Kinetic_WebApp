-- A second run stops here and changes nothing; 3915_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3915 and signature = '(done)') then raise exception '3915 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3915 (full test, 28 Dec 2026), human errors:
-- 1. The same UTR twice on one invoice or bill, or as two advances, is refused; so is a payment dated before the job order and the proforma, and an advance more than a year back.
-- 2. Lots together never hold more than the BL. A lot can be corrected or removed as long as no NOC was made for it.
-- 3. A box typed by mistake can be taken off a job order, with a reason, as long as it has no date, paper or bill. The same box twice on one job order and negative figures are refused.
-- 4. ETA, ETB, IGM and terminal of a voyage: every job order that follows gets a history line that says where it was changed. A box that has arrived keeps its ETA, as the screen says.
-- 5. Papers for CFS OUT: a number has a digit in it, a paper is not dated in the future, the DO does not end before it starts. 6. RMS taken off again: the box waits for customs again.
-- 7. Credit and debit notes: number of at most 16 characters (GST rule), not dated in the future or before the invoice.
-- Every check looks only at what is being changed, so nothing saved before is stopped.
insert into public._functions_before (migration, signature, body)
select 3915, s, pg_get_functiondef(s::regprocedure) from unnest(array['public.cfs_receipt_before()', 'public.cfs_bill_payment_before()', 'public.cfs_advance_before()', 'public.cfs_container_before()',
  'public.cfs_jo_to_voyage()', 'public.cfs_master_to_jobs()', 'public.cfs_save_note(jsonb,jsonb)']) s;

create function public.cfs_lot_guard() returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare v_bl int; v_sum int; v_noc text;
begin
  if tg_op = 'UPDATE' then
    if new.packages is not distinct from old.packages and new.job_order_id = old.job_order_id then return new; end if;
    select noc_no into v_noc from public.cfs_noc where lot_id = new.id and cancelled_at is null limit 1;
    if found then raise exception 'NOC % is made for this lot. Cancel it first.', v_noc using errcode = 'check_violation'; end if;
  end if;
  if new.packages <= 0 then raise exception 'Packages must be a whole number above zero.' using errcode = 'check_violation'; end if;
  select packages into v_bl from public.cfs_job_orders where id = new.job_order_id for update; -- two people adding a lot at once wait for each other
  select coalesce(sum(packages), 0) into v_sum from public.cfs_lots where job_order_id = new.job_order_id and id <> new.id;
  if v_sum + new.packages > v_bl then raise exception 'The BL has % packages and the other lots hold %. This lot can have % at most.', v_bl, v_sum, greatest(0, v_bl - v_sum) using errcode = 'check_violation'; end if;
  return new;
end $f$;
create trigger cfs_lot_guard before insert or update on public.cfs_lots for each row execute function public.cfs_lot_guard();

create function public.cfs_lot_remove(p_lot uuid) returns void language plpgsql security definer set search_path to 'public' as $f$
declare l public.cfs_lots; v_no text;
begin
  select * into l from public.cfs_lots where id = p_lot and tenant_id = public.auth_tenant_id() for update;
  if not found or not (public.cfs_ok(l.tenant_id, 'cfs.noc.use') or public.cfs_ok(l.tenant_id, 'cfs.out.use') or public.cfs_ok(l.tenant_id, 'cfs.jo.use')) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  select noc_no into v_no from public.cfs_noc where lot_id = l.id order by cancelled_at nulls first limit 1;
  if found then raise exception 'NOC % was made for lot %, so the lot stays. Correct its packages instead.', v_no, l.lot_no using errcode = 'check_violation'; end if;
  select coalesce(nullif(proforma_no, ''), invoice_no) into v_no from public.cfs_invoices where lot_id = l.id limit 1;
  if found then raise exception 'Invoice % is for lot %, so the lot stays.', v_no, l.lot_no using errcode = 'check_violation'; end if;
  update public.cfs_containers set lot_id = null where lot_id = l.id;
  delete from public.cfs_lots where id = l.id;
  insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, by_name) values (l.tenant_id, l.job_order_id, 'dates', 'Lot ' || l.lot_no || ' (' || coalesce(l.packages::text, '?') || ' packages) removed', (select name from public.profiles where id = auth.uid()));
end $f$;

create function public.cfs_box_remove(p_box uuid, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $f$
declare c public.cfs_containers; v_no text;
begin
  select * into c from public.cfs_containers where id = p_box and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.cfs_ok(c.tenant_id, 'cfs.jo.use') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'A reason is needed to take a container off.' using errcode = 'check_violation'; end if;
  if coalesce(c.port_in_date, c.cfs_in_date, c.cfs_out_date, c.empty_date) is not null then raise exception 'Container % has arrived already, so it stays on this job order. Take its dates back first if they are wrong.', c.container_no using errcode = 'check_violation'; end if;
  select 'NOC ' || n.noc_no into v_no from public.cfs_noc_rows r join public.cfs_noc n on n.id = r.noc_id where r.container_id = c.id limit 1;
  if v_no is null then select 'invoice ' || coalesce(nullif(i.proforma_no, ''), i.invoice_no) into v_no from public.cfs_invoices i where i.id in (select invoice_id from public.cfs_invoice_containers where container_id = c.id union select invoice_id from public.cfs_invoice_lines where container_id = c.id) limit 1; end if;
  if v_no is null then select 'bill ' || b.bill_no into v_no from public.cfs_bill_lines l join public.cfs_bills b on b.id = l.bill_id where l.container_id = c.id limit 1; end if;
  if v_no is null and exists (select 1 from public.cfs_notices where container_id = c.id) then v_no := 'a notice'; end if;
  if v_no is not null then raise exception 'Container % is on %, so it stays on this job order.', c.container_no, v_no using errcode = 'check_violation'; end if;
  delete from public.cfs_containers where id = c.id;
  insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, reason, by_name) values (c.tenant_id, c.job_order_id, 'dates', 'Container ' || c.container_no || ' taken off this job order', btrim(p_reason), (select name from public.profiles where id = auth.uid()));
end $f$;

create function public.cfs_jo_papers_check() returns trigger language plpgsql set search_path to 'public' as $f$
declare td date := (now() at time zone 'Asia/Kolkata')::date; o public.cfs_job_orders; r record;
begin
  if tg_op = 'UPDATE' then o := old; end if;
  for r in select * from (values ('Bill of Entry', new.boe_no, o.boe_no), ('Delivery Order', new.do_no, o.do_no), ('Out of Charge', new.ooc_no, o.ooc_no)) x(what, now_, was) where now_ is distinct from was and coalesce(btrim(now_), '') <> '' loop
    if r.now_ !~ '\d' or r.now_ !~ '^[A-Za-z0-9][A-Za-z0-9/ ._-]{0,39}$' then raise exception '"%" is not a % number. It needs at least one digit, and only letters, digits, / - and spaces.', r.now_, r.what using errcode = 'check_violation'; end if;
  end loop;
  for r in select * from (values ('Bill of Entry', new.boe_date, o.boe_date), ('Delivery Order', new.do_date, o.do_date), ('Out of Charge', new.ooc_date, o.ooc_date)) x(what, now_, was) where now_ is distinct from was and now_ is not null loop
    if r.now_ > td then raise exception 'The % date cannot be in the future.', r.what using errcode = 'check_violation'; end if;
    if r.now_ < td - 731 then raise exception 'The % date % is more than two years back.', r.what, to_char(r.now_, 'DD/MM/YYYY') using errcode = 'check_violation'; end if;
  end loop;
  if (new.do_validity, new.do_date) is distinct from (o.do_validity, o.do_date) then
    if new.do_validity < new.do_date then raise exception 'The DO cannot end (%) before its own date (%).', to_char(new.do_validity, 'DD/MM/YYYY'), to_char(new.do_date, 'DD/MM/YYYY') using errcode = 'check_violation'; end if;
    if new.do_validity is distinct from o.do_validity and new.do_validity > td + 366 then raise exception 'The DO cannot be valid for more than a year ahead.' using errcode = 'check_violation'; end if;
  end if;
  if (new.ooc_date, new.boe_date) is distinct from (o.ooc_date, o.boe_date) and new.ooc_date < new.boe_date then raise exception 'Out of Charge (%) cannot be before the Bill of Entry (%).', to_char(new.ooc_date, 'DD/MM/YYYY'), to_char(new.boe_date, 'DD/MM/YYYY') using errcode = 'check_violation'; end if;
  if (new.packages is distinct from o.packages and new.packages < 0) or (new.weight is distinct from o.weight and new.weight < 0) or (new.edi_count is distinct from o.edi_count and new.edi_count < 0) then raise exception 'Packages, weight and the number of containers cannot be below zero.' using errcode = 'check_violation'; end if;
  return new;
end $f$;
create trigger cfs_jo_papers_check before insert or update of boe_no, boe_date, do_no, do_date, do_validity, ooc_no, ooc_date, packages, weight, edi_count on public.cfs_job_orders for each row execute function public.cfs_jo_papers_check();

revoke all on function public.cfs_lot_guard(), public.cfs_jo_papers_check(), public.cfs_lot_remove(uuid), public.cfs_box_remove(uuid, text) from public, anon, authenticated;
grant execute on function public.cfs_lot_remove(uuid), public.cfs_box_remove(uuid, text) to authenticated;

do $x$ declare e text[]; d text; begin
  foreach e slice 1 in array array[
    array['public.cfs_receipt_before()', $a$raise exception 'The payment date cannot be in the future.'; end if;$a$, $b$raise exception 'The payment date cannot be in the future.'; end if;
  -- 3915: money that came before there was a job order or a proforma is an advance
  if new.advance_id is null and new.received_on < least(i.invoice_date, (i.created_at at time zone 'Asia/Kolkata')::date, (select (created_at at time zone 'Asia/Kolkata')::date from public.cfs_job_orders where id = i.job_order_id)) then raise exception 'The payment date (%) is before the job order and the proforma. Check the date. Money that really came before is saved under Advances and deposits.', to_char(new.received_on, 'DD/MM/YYYY'); end if;$b$],
    array['public.cfs_receipt_before()', $a$raise exception 'Type the UTR, cheque or DD number (cash: the receipt number).'; end if;$a$, $b$raise exception 'Type the UTR, cheque or DD number (cash: the receipt number).'; end if;
  if new.advance_id is null and new.mode <> 'Cash' and exists (select 1 from public.cfs_receipts r where r.invoice_id = i.id and r.voided_at is null and r.advance_id is null and public._cfs_no_key(r.reference) = public._cfs_no_key(new.reference)) then raise exception '% is already recorded on this invoice. Void that payment first if it was wrong.', btrim(new.reference); end if;$b$],
    array['public.cfs_bill_payment_before()', $a$    new.voided_at := null; new.void_reason := null;$a$, $b$    if coalesce(btrim(new.reference), '') <> '' and new.mode is distinct from 'Cash' and coalesce(current_setting('cfs.bill_carry', true), '') <> '1' and exists (select 1 from public.cfs_bill_payments p where p.bill_id = new.bill_id and p.voided_at is null and public._cfs_no_key(p.reference) = public._cfs_no_key(new.reference)) then raise exception '% is already recorded on this bill. Void that payment first if it was wrong.', btrim(new.reference); end if;
    new.voided_at := null; new.void_reason := null;$b$],
    array['public.cfs_advance_before()', $a$  if new.kind <> 'refund' and new.bank_txn_id is null$a$, $b$  if coalesce(current_setting('cfs.keep', true), '') <> '1' then
    if new.received_on < v_today - 366 then raise exception 'The date % is more than a year back.', to_char(new.received_on, 'DD/MM/YYYY'); end if;
    if new.mode <> 'Cash' then
      select x.adv_no into v_words from public.cfs_advances x where x.tenant_id = new.tenant_id and x.customer_id = new.customer_id and x.kind = new.kind and x.of_id is not distinct from new.of_id and x.voided_at is null and public._cfs_no_key(x.reference) = public._cfs_no_key(new.reference) limit 1;
      if found then raise exception '% is already saved as %. Void that one first if it was wrong.', new.reference, v_words; end if;
    end if;
  end if;
  if new.kind <> 'refund' and new.bank_txn_id is null$b$],
    array['public.cfs_container_before()', $a$  if new.rms then new.customs_status := coalesce(new.customs_status, 'Cleared'); end if;$a$, $b$  if new.rms then new.customs_status := coalesce(new.customs_status, 'Cleared'); end if;
  if tg_op = 'UPDATE' then
    -- 3915: RMS had cleared the box; without it the box waits for customs again
    if old.rms and not new.rms and old.customs_status = 'Cleared' and new.customs_status = 'Cleared' and new.cfs_out_date is null then new.customs_status := 'Pending'; end if;
  end if;
  if tg_op = 'INSERT' or (new.container_no, new.job_order_id) is distinct from (old.container_no, old.job_order_id) then
    if exists (select 1 from public.cfs_containers c where c.job_order_id = new.job_order_id and c.container_no = new.container_no and c.id <> new.id) then raise exception 'Container % is on this job order already.', new.container_no using errcode = 'unique_violation'; end if;
  end if;
  if tg_op = 'INSERT' or (new.weight, new.packages) is distinct from (old.weight, old.packages) then
    if new.weight < 0 or new.packages < 0 then raise exception 'Weight and packages of % cannot be below zero.', new.container_no using errcode = 'check_violation'; end if;
  end if;$b$],
    array['public.cfs_jo_to_voyage()', $a$ then btrim(new.port_of_discharge) end;
begin$a$, $b$ then btrim(new.port_of_discharge) end;
  v_all boolean := tg_op = 'INSERT' or new.voyage_id is distinct from old.voyage_id; v_eta date; v_etb date; v_igm text; v_igmd date;
begin$b$],
    array['public.cfs_jo_to_voyage()', $a$  update public.cfs_voyages set terminal = coalesce(term, terminal), eta = coalesce(new.eta, eta), etb = coalesce(new.etb, etb), igm_no = coalesce(nullif(btrim(new.igm_no), ''), igm_no), igm_date = coalesce(new.igm_date, igm_date)
   where id = new.voyage_id and tenant_id = new.tenant_id
     and (terminal, eta, etb, igm_no, igm_date) is distinct from (coalesce(term, terminal), coalesce(new.eta, eta), coalesce(new.etb, etb), coalesce(nullif(btrim(new.igm_no), ''), igm_no), coalesce(new.igm_date, igm_date));$a$, $b$  perform set_config('cfs.voyage_by', new.jo_no, true); -- 3915: the history of the other job orders says where it was changed
  -- only what was changed here goes to the voyage: a job order that kept its old ETA must not push it back when its IGM is typed
  if v_all or new.port_of_discharge is distinct from old.port_of_discharge then null; else term := null; end if;
  if v_all or new.eta is distinct from old.eta then v_eta := new.eta; end if;
  if v_all or new.etb is distinct from old.etb then v_etb := new.etb; end if;
  if v_all or new.igm_no is distinct from old.igm_no then v_igm := nullif(btrim(new.igm_no), ''); end if;
  if v_all or new.igm_date is distinct from old.igm_date then v_igmd := new.igm_date; end if;
  update public.cfs_voyages set terminal = coalesce(term, terminal), eta = coalesce(v_eta, eta), etb = coalesce(v_etb, etb), igm_no = coalesce(v_igm, igm_no), igm_date = coalesce(v_igmd, igm_date)
   where id = new.voyage_id and tenant_id = new.tenant_id
     and (terminal, eta, etb, igm_no, igm_date) is distinct from (coalesce(term, terminal), coalesce(v_eta, eta), coalesce(v_etb, etb), coalesce(v_igm, igm_no), coalesce(v_igmd, igm_date));$b$],
    array['public.cfs_jo_to_voyage()', $a$  return null;
end$a$, $b$  perform set_config('cfs.voyage_by', '', true);
  if tg_op = 'UPDATE' and new.voyage_id is not distinct from old.voyage_id then
    insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, from_value, to_value, by_name)
    select new.tenant_id, new.id, 'voyage_sync', coalesce(new.vessel || ' ', '') || coalesce(new.voyage, '') || ' changed here, for every job order on it', public._cfs_voyage_words(old.eta, old.etb, old.igm_no, old.port_of_discharge, new.eta, new.etb, new.igm_no, new.port_of_discharge), public._cfs_voyage_words(new.eta, new.etb, new.igm_no, new.port_of_discharge, old.eta, old.etb, old.igm_no, old.port_of_discharge), (select name from public.profiles where id = auth.uid())
     where (new.eta, new.etb, new.igm_no, new.port_of_discharge) is distinct from (old.eta, old.etb, old.igm_no, old.port_of_discharge);
  end if;
  return null;
end$b$],
    array['public.cfs_master_to_jobs()', $a$declare r record; v_val text;$a$, $b$declare r record; v_val text; o public.cfs_job_orders; n public.cfs_job_orders; v_in boolean; v_by text := nullif(current_setting('cfs.voyage_by', true), '');$b$],
    array['public.cfs_master_to_jobs()', $a$update public.cfs_job_orders set voyage = new.voyage, eta = coalesce(new.eta, eta), etb = coalesce(new.etb, etb),$a$, $b$select * into o from public.cfs_job_orders where id = r.id;
        -- 3915: a job order whose boxes have reached the port keeps its ETA and ETB
        v_in := exists (select 1 from public.cfs_containers c where c.job_order_id = r.id and coalesce(c.port_in_date, c.cfs_in_date) is not null);
        update public.cfs_job_orders set voyage = new.voyage, eta = case when v_in then coalesce(eta, new.eta) else coalesce(new.eta, eta) end, etb = case when v_in then coalesce(etb, new.etb) else coalesce(new.etb, etb) end,$b$],
    array['public.cfs_master_to_jobs()', $a$vessel = coalesce((select name from public.cfs_vessels where id = new.vessel_id), vessel)
         where id = r.id;$a$, $b$vessel = coalesce((select name from public.cfs_vessels where id = new.vessel_id), vessel)
         where id = r.id returning * into n;
        if (n.eta, n.etb, n.igm_no, n.port_of_discharge) is distinct from (o.eta, o.etb, o.igm_no, o.port_of_discharge) then
          insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, from_value, to_value, by_name) values (n.tenant_id, n.id, 'voyage_sync', coalesce(n.vessel || ' ', '') || coalesce(n.voyage, '') || ' changed on ' || coalesce('job order ' || v_by, 'Vessels and voyages'),
            public._cfs_voyage_words(o.eta, o.etb, o.igm_no, o.port_of_discharge, n.eta, n.etb, n.igm_no, n.port_of_discharge), public._cfs_voyage_words(n.eta, n.etb, n.igm_no, n.port_of_discharge, o.eta, o.etb, o.igm_no, o.port_of_discharge), (select name from public.profiles where id = auth.uid()));
        end if;$b$],
    array['public.cfs_save_note(jsonb,jsonb)', $a$  if coalesce(btrim(p_note->>'reason'), '') = '' then raise exception 'A reason is needed.'; end if;$a$, $b$  if coalesce(btrim(p_note->>'reason'), '') = '' then raise exception 'A reason is needed.'; end if;
  if length(btrim(p_note->>'note_no')) > 16 then raise exception 'A credit or debit note number has at most 16 characters (GST rule). % has %.', btrim(p_note->>'note_no'), length(btrim(p_note->>'note_no')); end if;
  if btrim(p_note->>'note_no') !~ '^[A-Za-z0-9/-]+$' then raise exception 'A note number has only letters, digits, / and -.'; end if;
  if nullif(p_note->>'note_date', '')::date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The note date cannot be in the future.'; end if;$b$],
    array['public.cfs_save_note(jsonb,jsonb)', $a$raise exception 'A note is raised against an issued invoice only.'; end if;$a$, $b$raise exception 'A note is raised against an issued invoice only.'; end if;
    if nullif(p_note->>'note_date', '')::date < inv.invoice_date then raise exception 'The note date cannot be before the invoice (%).', to_char(inv.invoice_date, 'DD/MM/YYYY'); end if;$b$],
    array['public.cfs_save_note(jsonb,jsonb)', $a$raise exception 'Bill not found.'; end if;$a$, $b$raise exception 'Bill not found.'; end if;
    if nullif(p_note->>'note_date', '')::date < bl.bill_date then raise exception 'The note date cannot be before the bill (%).', to_char(bl.bill_date, 'DD/MM/YYYY'); end if;$b$]] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3915: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

-- of the four dates and numbers of a voyage, those that changed, in words
create function public._cfs_voyage_words(a date, b date, c text, d text, a2 date, b2 date, c2 text, d2 text) returns text language sql immutable set search_path to 'public' as $f$
  select nullif(concat_ws(', ', case when a is distinct from a2 then 'ETA ' || coalesce(to_char(a, 'DD/MM/YYYY'), 'blank') end, case when b is distinct from b2 then 'ETB ' || coalesce(to_char(b, 'DD/MM/YYYY'), 'blank') end,
    case when c is distinct from c2 then 'IGM ' || coalesce(nullif(c, ''), 'blank') end, case when d is distinct from d2 then 'terminal ' || coalesce(nullif(d, ''), 'blank') end), '')
$f$;
revoke all on function public._cfs_voyage_words(date, date, text, text, date, date, text, text) from public, anon, authenticated;
insert into public._functions_before (migration, signature, body) values (3915, '(done)', 'select 1');
