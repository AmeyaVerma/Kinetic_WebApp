-- Undo 3020: every save counts as an edit again. The faster reads (indexes, _detention_rows, rks_mnr_boxes) give the same rows and can stay.
create or replace function public.bump_version() returns trigger language plpgsql set search_path to 'public' as $$ begin new.version := coalesce(old.version, 1) + 1; return new; end $$;
do $u$ declare d text; begin
  d := pg_get_functiondef('public.audit_row_change()'::regprocedure);
  execute replace(d, 'if tg_op = ''UPDATE'' and new *= old then return new; end if; -- 3020: nothing changed, nothing to record', '');
  d := pg_get_functiondef('public.record_zoho_status(uuid,text)'::regprocedure);
  execute replace(d, ' and deleted_at is null
     and (zoho_status is distinct from p_status or (p_status = ''Paid'' and (paid_at is null or status is distinct from ''Paid'')) or (p_status = ''Void'' and status is distinct from ''Cancelled''))', '');
end $u$;
