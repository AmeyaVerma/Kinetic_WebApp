-- 3410 (F196): the history keeps only real changes from now on. Nothing is removed: every old line stays in audit_log.
-- What was wrong: an open invoice renews its "being edited" mark every minute, and each Zoho reading stamps the invoice. Both were stored as an edit,
-- with the whole invoice twice, and both recalculated the booking. 3020 stopped the booking lines that changed nothing at all; this stops the lines
-- where only such a mark, a counter or a time stamp moved. It also shows real changes first: old empty lines no longer use up the 300 a record shows.
insert into public._functions_before (migration, signature, body) select 3410, s, pg_get_functiondef(s::regprocedure)
  from unnest(array['public.audit_row_change()', 'public.ff_container_totals()', 'public.ff_invoice_step_trg()', 'public.record_history(text,uuid)']) s on conflict do nothing;

-- A record without the fields no person ever sees change on its History. "version" counts saves on these three tables only; elsewhere it is a real value
-- (a document's version), so it stays. lc_closed stays: closing a booking is news.
create or replace function public._audit_core(p_table text, p jsonb) returns jsonb language sql immutable parallel safe set search_path to 'public' as $$
  select case p_table
    when 'ff_shipments' then p - array['updated_at', 'version', 'lc_stage', 'lc_done', 'lc_total', 'lc_next', 'lc_last_step', 'lc_last_date', 'lc_last_at', 'lc_last_by']
    when 'bookings' then p - array['updated_at', 'version']
    when 'bls' then p - array['updated_at', 'version']
    when 'invoices' then p - array['updated_at', 'editing_by', 'editing_name', 'editing_at', 'zoho_last_read_at', 'saved_at']
    else p - 'updated_at' end
$$;
revoke all on function public._audit_core(text, jsonb) from public, anon, authenticated;

-- the number in a text box, or nothing when it is not a plain number
create or replace function public._num_or_null(p text) returns numeric language sql immutable parallel safe set search_path to 'public' as $$
  select case when btrim(p) ~ '^\d{1,15}(\.\d{1,9})?$' then btrim(p)::numeric end
$$;
revoke all on function public._num_or_null(text) from public, anon, authenticated;

create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn);
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception '3410: % is not as expected near: %', p_fn, left(p_old, 60); end if;
  execute replace(d, p_old, p_new);
end $$;

select pg_temp.swap('public.audit_row_change()', E'  rec_id := coalesce(',
  E'  if tg_op = ''UPDATE'' and public._audit_core(tg_table_name, to_jsonb(new)) = public._audit_core(tg_table_name, to_jsonb(old)) then return new; end if; -- 3410: only a mark, counter or time stamp moved\n  rec_id := coalesce(');

-- the "being edited" mark and the Zoho reading time do not touch the booking
select pg_temp.swap('public.ff_invoice_step_trg()', E'begin\n  begin\n', E'begin\n  -- 3410: only the editing mark or the Zoho reading time moved\n  if tg_op = ''UPDATE'' and tg_table_name = ''invoices'' then\n    if (to_jsonb(new) - array[''editing_by'', ''editing_name'', ''editing_at'', ''zoho_last_read_at'']) = (to_jsonb(old) - array[''editing_by'', ''editing_name'', ''editing_at'', ''zoho_last_read_at'']) then return null; end if;\n  end if;\n  begin\n');

-- a container date does not rewrite the booking: its totals are written only when a total is a different number ("1000" and "1000.000" are the same)
select pg_temp.swap('public.ff_container_totals()', 'where id = v_id and public.ff_rules_tenant(ff_shipments.tenant_id);',
 E'where id = v_id and public.ff_rules_tenant(ff_shipments.tenant_id)
     and v_cnt > 0 -- 3410
     and ((v_pk > 0 and public._num_or_null(packages) is distinct from v_pk) or (v_net > 0 and net_weight_kg is distinct from v_net) or (v_gr > 0 and public._num_or_null(gross_weight_kg) is distinct from v_gr));');

-- writing the booking each time also refused a container change on a closed booking of a closed month. That rule stays, now said by itself.
select pg_temp.swap('public.ff_container_totals()', E'begin\n  select count(*)', E'begin
  if exists (select 1 from public.ff_shipments s where s.id = v_id and public.ff_rules_tenant(s.tenant_id) and coalesce(s.lc_closed, false) and s.period_unlocked_at is null
               and public.period_is_closed(s.tenant_id, s.created_at::date)) then -- 3410: as tg_period_lock
    raise exception ''This record is dated in a closed period. Ask an Admin to reopen the period first.'' using errcode = ''restrict_violation'';
  end if;
  select count(*)');

-- the 300 newest REAL changes of a record (old empty lines are skipped here, not deleted)
select pg_temp.swap('public.record_history(text,uuid)', 'and a.record_id = p_record and a.table_name = p_table',
 E'and a.record_id = p_record and a.table_name = p_table
     and not (a.action = ''UPDATE'' and a.old_data is not null and a.new_data is not null and public._audit_core(a.table_name, a.old_data) = public._audit_core(a.table_name, a.new_data)) -- 3410');
