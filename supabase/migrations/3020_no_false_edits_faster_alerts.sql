/* Siddharth, 24 Dec: "make sure the ERP is smooth and running". What was wrong: the hourly Zoho status job rewrote every open invoice even when nothing changed; each rewrite recalculated its booking's
   lifecycle two or three times, and each of those raised the booking's version and stored a full before-and-after copy in audit_log. 4,012 of 4,284 booking "edits" in 3 days changed nothing but the version.
   That slowed the alerts and at-risk lists (they read the audit log) and could tell staff "someone saved this since you opened it" when nobody had. No answer of any screen changes here. */

create temp table t_det on commit drop as select x.* from public._detention_rows('1aca8f16-a17c-4a99-96a9-a67302d0a430', true) x union all select y.* from public._detention_rows('346b813c-572d-487a-ba55-e800f04753fd', true) y;
create temp table t_mnr on commit drop as select * from public.rks_mnr_boxes() limit 0;
create or replace function pg_temp.as_sid() returns void language plpgsql as $$ begin update public.profiles set active_tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' where id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2';
  perform set_config('request.jwt.claims', '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}', true); perform set_config('app.auth_tenant_c', '', true); end $$;
do $$ declare v uuid; begin select active_tenant_id into v from public.profiles where id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; perform set_config('app.keep_ten', coalesce(v::text, ''), true); perform pg_temp.as_sid(); insert into t_mnr select * from public.rks_mnr_boxes(); end $$;

/* 1. a save that changes nothing is not an edit */
create or replace function public.bump_version() returns trigger language plpgsql set search_path to 'public' as $$
begin
  new.version := old.version;
  if not (new *= old) then new.version := coalesce(old.version, 1) + 1; end if;
  return new;
end $$;

create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn);
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception 'swap % : %', p_fn, left(p_old, 60); end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.swap('public.audit_row_change()', E'begin\n  rec_id :=', E'begin\n  if tg_op = ''UPDATE'' and new *= old then return new; end if; -- 3020: nothing changed, nothing to record\n  rec_id :=');
select pg_temp.swap('public.ff_recompute_lifecycle(uuid)', E'lc_last_by = v_last.ticked_by_name\n     where id = p_ff;', E'lc_last_by = v_last.ticked_by_name\n     where id = p_ff\n       and (lc_stage, lc_done, lc_total, lc_closed, lc_next, lc_last_step, lc_last_date, lc_last_at, lc_last_by)\n           is distinct from (coalesce(v_last.name, ''Not started''), v_done, v_total, v_closed, v_next, v_last.name, v_last.done_on, v_last.ticked_at, v_last.ticked_by_name);');
/* 2. the hourly Zoho status touches an invoice only when its status there moved, and leaves deleted invoices alone (one was refused every hour) */
select pg_temp.swap('public.record_zoho_status(uuid,text)', 'where id = p_id and made_in_erp and zoho_invoice_id is not null;', 'where id = p_id and made_in_erp and zoho_invoice_id is not null and deleted_at is null
     and (zoho_status is distinct from p_status or (p_status = ''Paid'' and (paid_at is null or status is distinct from ''Paid'')) or (p_status = ''Void'' and status is distinct from ''Cancelled''));');

/* 3. the two lists that read the audit log find the ETA changes directly */
create index if not exists audit_log_pod_eta_moves on public.audit_log (record_id) where table_name = 'ff_shipments' and action = 'UPDATE' and (old_data ->> 'pod_eta') is not null and (old_data ->> 'pod_eta') is distinct from (new_data ->> 'pod_eta');
create index if not exists audit_log_eta_moves on public.audit_log (tenant_id, changed_at) where table_name = 'ff_shipments' and action = 'UPDATE' and (old_data ->> 'eta') is distinct from (new_data ->> 'eta') and (old_data ->> 'eta') is not null;
analyze public.audit_log;

/* 4. free days and MNR: a booking's ticks are read once per booking, not once per container */
do $d$ declare d text := pg_get_functiondef('public._detention_rows(uuid,boolean)'::regprocedure); n text; r record; begin
  for r in select * from (values
    (E'  base as (\n', E'  tk as materialized (\n    select t.ff_shipment_id fid, max(t.done_on) filter (where st.code = ''imp_fpod_arrived'') fp, max(t.done_on) filter (where st.code = ''imp_discharged'') dc, max(t.done_on) filter (where st.code = ''imp_empty_drop'') ed\n      from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id join public.ff_shipments f0 on f0.id = t.ff_shipment_id and f0.tenant_id = p_tenant\n     where st.code in (''imp_fpod_arrived'', ''imp_discharged'', ''imp_empty_drop'') and t.unticked_at is null and not t.skipped group by 1),\n  base as (\n'),
    ('public._ff_tick_date(f.id, ''imp_fpod_arrived'')', 'tk.fp'), ('public._ff_tick_date(f.id, ''imp_discharged'')', 'tk.dc'), ('public._ff_tick_date(f.id, ''imp_empty_drop'')', 'tk.ed'),
    ('cross join today td left join public.ff_containers c', 'cross join today td left join tk on tk.fid = f.id left join public.ff_containers c')) v(o, w) loop
    n := replace(d, r.o, r.w); if n = d then raise exception 'det: %', left(r.o, 50); end if; d := n;
  end loop;
  execute d;
end $d$;
do $m$ declare d text := pg_get_functiondef('public.rks_mnr_boxes()'::regprocedure); n text; begin
  n := regexp_replace(d, '\(select max\(t\.done_on\)::date from public\.ff_lifecycle_ticks t join public\.ff_steps_raw\(f\.id\) s on s\.id = t\.step_id\s+where t\.ff_shipment_id = f\.id and t\.unticked_at is null and s\.code in \(''imp_on_board'', ''exp_sailed''\)\)', 'sl.d');
  if n = d then raise exception 'mnr sailed'; end if; d := n;
  n := replace(d, 'with det as (select d.* from public._detention_rows(v_ten, false) d)', 'with det as materialized (select d.* from public._detention_rows(v_ten, false) d),
  sl as materialized (select f1.id, (select max(t.done_on)::date from public.ff_lifecycle_ticks t join public.ff_steps_raw(f1.id) s on s.id = t.step_id where t.ff_shipment_id = f1.id and t.unticked_at is null and s.code in (''imp_on_board'', ''exp_sailed'')) d
                        from public.ff_shipments f1 where f1.tenant_id = v_ten and f1.deleted_at is null)');
  if n = d then raise exception 'mnr cte'; end if; d := n;
  n := replace(d, 'left join public.lines l on l.id = f.line_id', 'left join public.lines l on l.id = f.line_id left join sl on sl.id = f.id'); if n = d then raise exception 'mnr join'; end if; execute n;
end $m$;

/* 5. signed-out visitors cannot call these any more (each already refused them inside) */
do $r$ declare f text; begin foreach f in array array['zoho_note_failure(uuid,text)','soa_mark_sent(uuid,text)','soa_customer_step(uuid,date,text,text,text)','ff_docs_missing(uuid,uuid)','docs_required_get()','docs_required_set(text,text[])','ff_shipments_grant_new_columns()','ff_rks_invoice(uuid,uuid)','invoice_docs_missing_many(uuid[])','party_gstin_gap(uuid)'] loop
  execute 'grant execute on function public.' || f || ' to authenticated, service_role'; execute 'revoke execute on function public.' || f || ' from public, anon'; end loop; end $r$;
alter function public._purchase_bill_no(text, text, text) set search_path to 'public';

do $t$
declare n int; b uuid; v int; a bigint;
begin
  select count(*) into n from ((select * from t_det except all (select x.* from public._detention_rows('1aca8f16-a17c-4a99-96a9-a67302d0a430', true) x union all select y.* from public._detention_rows('346b813c-572d-487a-ba55-e800f04753fd', true) y))
    union all ((select x.* from public._detention_rows('1aca8f16-a17c-4a99-96a9-a67302d0a430', true) x union all select y.* from public._detention_rows('346b813c-572d-487a-ba55-e800f04753fd', true) y) except all select * from t_det)) q; if n <> 0 then raise exception 'H1 detention differs %', n; end if;
  if (select count(*) from t_mnr) < 100 then raise exception 'H2 empty'; end if;
  select count(*) into n from ((select * from t_mnr except all select * from public.rks_mnr_boxes()) union all (select * from public.rks_mnr_boxes() except all select * from t_mnr)) q; if n <> 0 then raise exception 'H3 mnr differs %', n; end if;
  begin
    select id, version into b, v from public.ff_shipments where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and deleted_at is null and closed_at is null and booking_type = 'Import' limit 1;
    select count(*) into a from public.audit_log where record_id = b;
    perform public.ff_recompute_lifecycle(b); update public.ff_shipments set remark = remark where id = b;
    if (select version from public.ff_shipments where id = b) <> v or (select count(*) from public.audit_log where record_id = b) <> a then raise exception 'H4 still counted'; end if;
    update public.ff_shipments set remark = coalesce(remark, '') || ' x' where id = b;
    if (select version from public.ff_shipments where id = b) <> v + 1 or (select count(*) from public.audit_log where record_id = b) <> a + 1 then raise exception 'H5 a real edit is not counted'; end if;
    raise exception 'TESTS_OK';
  exception when others then if sqlerrm <> 'TESTS_OK' then raise; end if; end;
  update public.profiles set active_tenant_id = nullif(current_setting('app.keep_ten', true), '')::uuid where id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2';
end $t$;
