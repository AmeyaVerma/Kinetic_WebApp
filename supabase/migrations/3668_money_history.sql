-- A second run stops here and changes nothing; 3668_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3668 and signature = '(done)') then raise exception '3668 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3668 Full history on the money records that had none (D7): who, when, before and after. RKS and Kinetic only (switch: money_history); Fedrex writes no more lines than before.
-- Read by Admins only (audit_log and record_history were already so): these records hold what we pay. What a reading job writes leaves no line: _audit_core leaves out its fields, and the
-- tables a job fills are recorded only when a person is signed in. 3669 adds the containers, leases, empty moves and repairs.
-- The yes for a credit note (rks_credit_note_yes) already writes its own line, so it gets no second one.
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

create or replace function public.money_history_line() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end; o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; d jsonb := coalesce(case when tg_op <> 'DELETE' then to_jsonb(new) end, to_jsonb(old)); v_t uuid; v_id uuid;
begin
  if tg_op = 'UPDATE' and (new *= old or public._audit_core(tg_table_name, n) = public._audit_core(tg_table_name, o)) then return null; end if;
  if tg_table_name in ('zoho_bank_matches', 'zoho_bills', 'sales_purchase_docs', 'sales_purchase_links', 'bank_txn_links') and (auth.uid() is null or coalesce(current_setting('app.bank_follow', true), '') = '1') then return null; end if; -- a reading job
  v_t := (d ->> 'tenant_id')::uuid;
  if v_t is null and tg_table_name = 'mnr_estimate_lines' then select e.tenant_id into v_t from public.mnr_estimates e where e.id = (d ->> 'estimate_id')::uuid; end if;
  if v_t is null or not public.feature_on(v_t, 'money_history') then return null; end if;
  -- the record's own id; tables without one are kept under what they belong to
  -- (a repair job's id is a text like a job number: its line stands without an id, never stopping the save)
  v_id := case when d ? 'id' then public.try_uuid(d ->> 'id') else public.try_uuid(coalesce(d ->> 'note_id', d ->> 'bill_id', d ->> 'move_id', d ->> 'lease_id', d ->> 'line_id', d ->> 'container_id', d ->> 'ff_shipment_id')) end;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, old_data, new_data, device)
  values (v_t, tg_table_name, v_id, tg_op, auth.uid(), public.auth_role(), o, n, public._request_device());
  return null;
end $$;
revoke all on function public.money_history_line() from public, anon, authenticated;

select pg_temp.swap(3668, 'public._audit_core(text,jsonb)', $a$    else p - 'updated_at' end$a$, $b$    -- 3668: what the reading jobs write
    when 'sales_purchase_docs' then p - array['updated_at', 'inv_read']
    when 'zoho_bank_matches' then p - array['score', 'reason', 'attempt_at', 'written_at', 'error']
    when 'zoho_bills' then p - array['attempt_at', 'attempts', 'last_read_at', 'zoho_status', 'attachment_note']
    when 'kl_booking_slot_costs' then p - array['updated_at', 'updated_by']
    else p - 'updated_at' end$b$);

do $t$ declare t text; begin
  foreach t in array array['vendor_bills', 'vendor_bill_lines', 'purchase_payments', 'bank_txn_links', 'paid_line_ok', 'soa_rebate_invoices', 'sales_purchase_docs', 'sales_purchase_links', 'agent_statement_payments',
    'zoho_bank_matches', 'zoho_bills', 'ff_line_paid'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_history', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.money_history_line()', t || '_history', t);
  end loop;
end $t$;

insert into public._functions_before (migration, signature, body) values (3668, '(done)', 'select 1');
notify pgrst, 'reload schema';
