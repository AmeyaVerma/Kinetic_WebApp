-- 1264 (KR2, 16 Dec): Kinetic freight bookings follow the RKS booking rules (KR0 S3, S4, S5, S7 and the MNR panel).
-- Each change swaps an is_rks_tenant(...) check for ff_rules_tenant(...): true for RKS (always) and Kinetic (ff_rks_rules), false for Fedrex.
-- So RKS is unchanged, Fedrex is unchanged, and Kinetic gets the RKS behaviour:
--   add_ff_step_file        : files can be added on each lifecycle step (was "Files on a lifecycle step are for RKS bookings").
--   booking_close_blockers  : close needs containers empty returned + invoices paid (rks_close_blockers).
--   tick_ff_step            : the "Close shipment" tick follows the same rule (no "every step done / mandatory documents / issued invoice").
--   delete_ff_doc_file      : an uploaded file is removed by whoever may upload, without a reason.
--   rks_line_free_days(_upd): a booking's free days are copied from its own company's line master.
--   rks_mnr_boxes           : the MNR panel (/mnr-tracking, the M4 daily list) lists the open company's own containers.
-- Company data stays per company: every function still reads only the open company's rows.
-- Only the named text changes; each replacement must hit exactly once or the whole file stops (nothing half-done).
-- Undo copy of the full definitions kept in public._functions_1264_before (closed to logins); 1264_undo.sql puts them back.

create table if not exists public._functions_1264_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('add_ff_step_file', 'booking_close_blockers', 'tick_ff_step', 'delete_ff_doc_file', 'rks_line_free_days', 'rks_line_free_days_upd', 'rks_mnr_boxes');
revoke all on public._functions_1264_before from anon, authenticated;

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
