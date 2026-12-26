-- A second run stops here and changes nothing; 3671_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3671 and signature = '(done)') then raise exception '3671 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3671 "Payment received" follows the invoices at Kinetic too (D9: F104, SQL 3403 for RKS). Switch: payment_step.
-- Freight: the same rule as RKS. NVOCC: the step is ticked with the last payment's date once every sales invoice, proforma and debit note of the booking is settled, by the same test as the release
-- card (_kl_release_rows, 3521); a new unpaid one, a voided payment, or a credit note that still waits for an Admin's yes takes it off. Kinetic's old draft invoices from before the ERP count as paid there and so here. No recorded payment, no tick.
-- A person who ticked the step keeps his name as long as everything is paid; the history keeps it after that. This step only shows the state, it is no second gate.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

select pg_temp.swap(3671, 'public.ff_invoice_step_sync(uuid)', $a$if public.is_rks_tenant(s.tenant_id) then perform$a$, $b$if public.is_rks_tenant(s.tenant_id) or public._kl_feature(s.tenant_id, 'payment_step') then perform$b$);

create or replace function public._kl_payment_step_sync(p_booking uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid; v_open text; v_n int; v_on date;
begin
  select b.tenant_id into v_t from public.bookings b where b.id = p_booking and b.module = 'nvocc';
  if v_t is null or not public._kl_feature(v_t, 'payment_step') then return; end if;
  select count(*), string_agg(case when r.key like 'note:%' then r.label || ' (waits for an Admin''s yes)' else r.ref end, ', ' order by r.ord, r.ref, r.label) filter (where not r.ok) into v_n, v_open from public._kl_release_rows(p_booking) r where r.key like 'inv:%' or r.key like 'note:%';
  if v_open is not null then
    update public.booking_milestones m set completed_at = null, completed_by = null, note = 'Taken off by Invoicing. Not paid yet: ' || v_open where m.booking_id = p_booking and m.key = 'lc_payment_received' and m.completed_at is not null;
  elsif v_n > 0 then
    select max(r.received_on) into v_on from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id
     where i.booking_id = p_booking and i.ff_shipment_id is null and i.type = 'AR' and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and r.voided_at is null;
    if v_on is not null then
      insert into public.booking_milestones (tenant_id, booking_id, key, completed_at, completed_by) values (v_t, p_booking, 'lc_payment_received', (v_on + time '12:00') at time zone 'Asia/Kolkata', 'Invoicing')
      on conflict (booking_id, key) do update set completed_at = excluded.completed_at, completed_by = excluded.completed_by, note = null
        where public.booking_milestones.completed_at is null or public.booking_milestones.completed_by = 'Invoicing' and public.booking_milestones.completed_at is distinct from excluded.completed_at;
    end if;
  end if;
end $$;
revoke all on function public._kl_payment_step_sync(uuid) from public, anon, authenticated;

create or replace function public.tg_kl_payment_step() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v uuid; w uuid; n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end; o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; skip constant text[] := array['editing_by', 'editing_name', 'editing_at', 'zoho_last_read_at', 'updated_at'];
begin
  if tg_op = 'UPDATE' and n - skip = o - skip then return null; end if;
  if tg_table_name = 'invoices' then
    if coalesce(n, o) ->> 'ff_shipment_id' is null then v := (n ->> 'booking_id')::uuid; w := (o ->> 'booking_id')::uuid; end if;
  else select i.booking_id into v from public.invoices i where i.id = coalesce(coalesce(n, o) ->> 'invoice_id', coalesce(n, o) ->> 'note_id')::uuid and i.ff_shipment_id is null; end if;
  begin
    if v is not null then perform public._kl_payment_step_sync(v); end if;
    if w is not null and w is distinct from v then perform public._kl_payment_step_sync(w); end if;
  exception when others then null; -- the invoice or payment itself is saved all the same
  end;
  return null;
end $$;
revoke all on function public.tg_kl_payment_step() from public, anon, authenticated;
drop trigger if exists zz_kl_payment_step on public.invoices; create trigger zz_kl_payment_step after insert or update or delete on public.invoices for each row execute function public.tg_kl_payment_step();
drop trigger if exists zz_kl_payment_step on public.invoice_receipts; create trigger zz_kl_payment_step after insert or update or delete on public.invoice_receipts for each row execute function public.tg_kl_payment_step();
drop trigger if exists zz_kl_payment_step on public.rks_credit_note_yes; create trigger zz_kl_payment_step after insert or delete on public.rks_credit_note_yes for each row execute function public.tg_kl_payment_step();

insert into public._functions_before (migration, signature, body) values (3671, '(done)', 'select 1');
notify pgrst, 'reload schema';
