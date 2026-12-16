-- 1264 proof (one block, everything rolled back; run in the SQL editor or psql). Applies 1264 inside the block.
-- RKS is only read (MNR panel and close blockers before = after). Kinetic is test data (written freely, rolled back).
do $proof$
declare res text[] := '{}'; rl text; v_k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; v_r uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';
  r_mnr_a1 text; r_mnr_s1 text; r_cb1 text; r_mnr_a2 text; r_mnr_s2 text; r_cb2 text; k_mnr1 text; k_mnr2 text;
  v_ff uuid; v_ff_ref text; v_code text; v_close uuid; v_file uuid; v_line uuid; v_fd int; b_file text; b_tick text; a_file text; a_tick text; a_del text;
begin
create temp table _who (tag text, uid uuid) on commit drop;
insert into _who
select 'K_ADMIN', p.id from public.profiles p where p.email = 'test-admin@kinetic-test.example' union all
(select 'R_ADMIN', m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
  where m.tenant_id = v_r and m.role = 'admin' and p.active_tenant_id = m.tenant_id order by m.user_id limit 1) union all
(select 'R_STAFF', m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
  where m.tenant_id = v_r and m.role = 'staff' and p.active_tenant_id = m.tenant_id order by m.user_id limit 1);
update public.profiles set active_tenant_id = v_k where id in (select uid from _who where tag like 'K_%');
grant select on _who to authenticated;
create function pg_temp.try_as(p_tag text, p_sql text) returns text language plpgsql as $f$
declare v text; o text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin execute p_sql into o; v := 'allowed: ' || coalesce(o, ''); exception when others then v := 'refused: ' || sqlerrm; end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;
-- the MNR panel as a login sees it: row count + fingerprint of every row
create function pg_temp.mnr(p_tag text) returns text language sql as $f$
  select pg_temp.try_as(p_tag, $q$select count(*) || ' rows, ' || md5(coalesce(string_agg(t::text, ',' order by t::text), '')) from public.rks_mnr_boxes() t$q$)
$f$;
-- close blockers on every RKS booking (fingerprint)
create function pg_temp.rks_cb() returns text language sql as $f$
  select count(*) || ' bookings, ' || md5(coalesce(string_agg(s.id || ':' || coalesce(array_to_string(public.booking_close_blockers(s.id), ';'), ''), ',' order by s.id), ''))
    from public.ff_shipments s where s.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and s.deleted_at is null
$f$;

-- test booking at Kinetic: KLF2627000001 (Kinetic test data)
select id, ref into v_ff, v_ff_ref from public.ff_shipments where tenant_id = v_k and ref = 'KLF2627000001' and deleted_at is null;
select x.code into v_code from public.ff_steps_raw(v_ff) x where not x.is_closing and x.code is not null and x.code not in ('imp_zoho_draft', 'exp_zoho_draft') order by x.seq limit 1;
select x.id into v_close from public.ff_steps_raw(v_ff) x where x.is_closing limit 1;
res := res || ('INFO: Kinetic test booking ' || v_ff_ref || ', step for a file: ' || coalesce(v_code, '?') || ', closing step found: ' || (v_close is not null));

-- ===== before =====
r_mnr_a1 := pg_temp.mnr('R_ADMIN'); r_mnr_s1 := pg_temp.mnr('R_STAFF'); r_cb1 := pg_temp.rks_cb(); k_mnr1 := pg_temp.mnr('K_ADMIN');
b_file := pg_temp.try_as('K_ADMIN', format($q$select public.add_ff_step_file(%L, %L, %L, 'proof.pdf', 1000, 'application/pdf')::text$q$, v_ff, v_code, v_k || '/' || v_ff || '/STEP_FILE/proof-1264-before.pdf'));
b_tick := pg_temp.try_as('K_ADMIN', format($q$select 'ticked' from (select public.tick_ff_step(%L, %L, current_date, null)) z$q$, v_ff, v_close));

-- ===== 1264 (file text) =====
create table if not exists public._functions_1264_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('add_ff_step_file', 'booking_close_blockers', 'tick_ff_step', 'delete_ff_doc_file', 'rks_line_free_days', 'rks_line_free_days_upd', 'rks_mnr_boxes');
revoke all on public._functions_1264_before from anon, authenticated;

execute $mig$
do $m$
declare
  c record; v_def text; v_new text;
begin
  if (select count(*) from public._functions_1264_before) <> 7 then raise exception '1264: expected 7 functions, found %.', (select count(*) from public._functions_1264_before); end if;
  for c in select * from (values
      ('add_ff_step_file',
       'if not public.is_rks_tenant(s.tenant_id) then raise exception ''Files on a lifecycle step are for RKS bookings.''',
       'if not public.ff_rules_tenant(s.tenant_id) then raise exception ''Files on a lifecycle step are not available for this company.'''),
      ('booking_close_blockers',
       'if public.is_rks_tenant((select s.tenant_id from public.ff_shipments s where s.id = p_ff))',
       'if public.ff_rules_tenant((select s.tenant_id from public.ff_shipments s where s.id = p_ff))'),
      ('tick_ff_step',
       'v_rks := public.is_rks_tenant(s.tenant_id);',
       'v_rks := public.ff_rules_tenant(s.tenant_id); -- 1264: RKS and Kinetic'),
      ('delete_ff_doc_file',
       'v_rks boolean := public.is_rks_tenant(public.auth_tenant_id());',
       'v_rks boolean := public.ff_rules_tenant(public.auth_tenant_id()); -- 1264: RKS and Kinetic'),
      ('rks_line_free_days',
       'and public.is_rks_tenant(new.tenant_id) then',
       'and public.ff_rules_tenant(new.tenant_id) then'),
      ('rks_line_free_days_upd',
       'and public.is_rks_tenant(new.tenant_id) then',
       'and public.ff_rules_tenant(new.tenant_id) then'),
      ('rks_mnr_boxes',
       'or not public.ff_rules_tenant(v_ten) or not public.is_rks_tenant(v_ten) then return; end if;',
       'or not public.ff_rules_tenant(v_ten) then return; end if; -- 1264: RKS and Kinetic')
    ) as t(fn, old_text, new_text)
  loop
    select def into v_def from public._functions_1264_before where name = c.fn;
    if (length(v_def) - length(replace(v_def, c.old_text, ''))) / length(c.old_text) <> 1 then
      raise exception '1264: % does not contain the expected text exactly once; nothing changed.', c.fn;
    end if;
    v_new := replace(v_def, c.old_text, c.new_text);
    execute v_new;
  end loop;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname in ('add_ff_step_file', 'booking_close_blockers', 'tick_ff_step', 'delete_ff_doc_file', 'rks_line_free_days', 'rks_line_free_days_upd', 'rks_mnr_boxes')
              and p.prosrc like '%is_rks_tenant(%') then
    raise exception '1264: a function still reads is_rks_tenant.';
  end if;
end $m$;
$mig$;

-- ===== after =====
r_mnr_a2 := pg_temp.mnr('R_ADMIN'); r_mnr_s2 := pg_temp.mnr('R_STAFF'); r_cb2 := pg_temp.rks_cb(); k_mnr2 := pg_temp.mnr('K_ADMIN');
res := res || (case when r_mnr_a1 = r_mnr_a2 and r_mnr_s1 = r_mnr_s2 then 'PROOF OK: RKS MNR panel unchanged for RKS Admin (' || r_mnr_a2 || ') and RKS staff (' || r_mnr_s2 || ')'
                    else 'PROOF FAILED: RKS MNR panel changed: ' || r_mnr_a1 || ' -> ' || r_mnr_a2 || ' / ' || r_mnr_s1 || ' -> ' || r_mnr_s2 end);
res := res || (case when r_cb1 = r_cb2 then 'PROOF OK: RKS close blockers unchanged on every RKS booking (' || r_cb2 || ')' else 'PROOF FAILED: RKS close blockers changed' end);
res := res || (case when k_mnr1 like 'allowed: 0 rows%' and k_mnr2 like 'allowed:%' and k_mnr2 not like 'allowed: 0 rows%'
                    then 'PROOF OK: MNR panel at Kinetic: before ' || k_mnr1 || ', after ' || k_mnr2
                    else 'PROOF FAILED: Kinetic MNR panel: ' || k_mnr1 || ' -> ' || k_mnr2 end);
res := res || (case when b_file like 'refused:%for RKS bookings%' then 'PROOF OK: before, Kinetic could not add a file on a lifecycle step' else 'PROOF FAILED: before step file: ' || b_file end);
a_file := pg_temp.try_as('K_ADMIN', format($q$select public.add_ff_step_file(%L, %L, %L, 'proof.pdf', 1000, 'application/pdf')::text$q$, v_ff, v_code, v_k || '/' || v_ff || '/STEP_FILE/proof-1264.pdf'));
res := res || (case when a_file like 'allowed:%' then 'PROOF OK: Kinetic Admin can now add a file on step ' || v_code || ' (version ' || substr(a_file, 10) || ')' else 'PROOF FAILED: after step file: ' || a_file end);
select id into v_file from public.ff_doc_files where ff_shipment_id = v_ff and slot = 'STEP_FILE' and deleted_at is null and storage_path like '%proof-1264.pdf' limit 1;
a_del := pg_temp.try_as('K_ADMIN', format($q$select 'removed' from (select public.delete_ff_doc_file(%L, null)) z$q$, v_file));
res := res || (case when a_del like 'allowed:%' and (select deleted_at is not null from public.ff_doc_files where id = v_file)
                    then 'PROOF OK: Kinetic Admin removes an uploaded file with no reason (as RKS)' else 'PROOF FAILED: delete: ' || a_del end);
res := res || (case when (select array_to_string(public.booking_close_blockers(v_ff), ';')) is not distinct from (select array_to_string(public.rks_close_blockers(v_ff), ';'))
                    then 'PROOF OK: Kinetic close blockers are the RKS ones: ' || coalesce(nullif(array_to_string(public.booking_close_blockers(v_ff), '; '), ''), '(none)') else 'PROOF FAILED: Kinetic close blockers' end);
a_tick := pg_temp.try_as('K_ADMIN', format($q$select 'ticked' from (select public.tick_ff_step(%L, %L, current_date, null)) z$q$, v_ff, v_close));
res := res || (case when b_tick like '%every other step%' and a_tick not like '%every other step%' and a_tick not like '%documents are missing%' and a_tick not like '%no issued invoice%'
                         and (a_tick like 'allowed:%' or a_tick like '%cannot be closed yet%')
                    then 'PROOF OK: Close shipment at Kinetic follows the RKS rule. Before: ' || b_tick || ' After: ' || a_tick
                    else 'PROOF FAILED: close tick. Before: ' || b_tick || ' After: ' || a_tick end);
-- free days from the line master (Kinetic lines have none yet; give one line 7 days inside this test)
select line_id into v_line from public.ff_shipments where id = v_ff;
update public.lines set free_days = 7 where id = (select line_id from public.ff_shipments where tenant_id = v_k and ref = 'KLF2627000004');
update public.ff_shipments set free_days = null, line_id = (select line_id from public.ff_shipments where tenant_id = v_k and ref = 'KLF2627000004') where id = v_ff;
select free_days into v_fd from public.ff_shipments where id = v_ff;
res := res || (case when v_fd = 7 then 'PROOF OK: a Kinetic booking takes its free days from its line (7 from the Kinetic line master)' else 'PROOF FAILED: free days ' || coalesce(v_fd::text, 'empty') end);
res := res || (case when not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('add_ff_step_file','booking_close_blockers','tick_ff_step','delete_ff_doc_file','rks_line_free_days','rks_line_free_days_upd','rks_mnr_boxes') and p.prosrc like '%is_rks_tenant(%')
                    then 'PROOF OK: none of the 7 booking functions reads is_rks_tenant any more' else 'PROOF FAILED: is_rks_tenant left' end);
raise exception 'ROLLBACK_RESULT:%', E'\n' || array_to_string(res, E'\n');
end $proof$;
