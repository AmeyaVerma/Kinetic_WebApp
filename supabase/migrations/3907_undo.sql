-- Undo 3907. A column or table with something typed in it stays and does no harm; the terminal NSDT stays in the list. The website before 3907 works after this.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; c text[]; used boolean; begin
  if not exists (select 1 from public._functions_before where migration = 3907 and signature = '(done)') then raise exception '3907 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 3907 and signature <> '(done)' loop execute r.body; end loop;
  drop function public.cfs_decide_proforma(uuid, boolean, text); drop function public.cfs_save_tariff(uuid, boolean, jsonb, jsonb, jsonb, jsonb);
  if not exists (select 1 from public.cfs_tariff_slabs) then drop table public.cfs_tariff_slabs; end if;
  if not exists (select 1 from public.cfs_notices) then drop table public.cfs_notices; end if;
  if not exists (select 1 from public.cfs_jo_steps where step = 20) then alter table public.cfs_jo_steps drop constraint cfs_jo_steps_step_check, add constraint cfs_jo_steps_step_check check (step between 1 and 19); end if;
  if not exists (select 1 from public.cfs_tariffs where storage_from <> 'after_free') then alter table public.cfs_tariffs drop column storage_from; end if;
  foreach c slice 1 in array array[['cfs_invoices', 'delivery_date'], ['cfs_invoices', 'approved_at'], ['cfs_invoices', 'approved_by_name'], ['cfs_invoices', 'approve_note'], ['cfs_containers', 'port_out_date'], ['cfs_containers', 'trailer_no'],
      ['cfs_containers', 'condition_remark'], ['cfs_charges', 'default_rate40'], ['cfs_tariffs', 'edited_at'], ['cfs_tariffs', 'edited_by_name']] loop
    execute format('select exists (select 1 from public.%I where %I is not null)', c[1], c[2]) into used;
    if not used then execute format('alter table public.%I drop column %I', c[1], c[2]); end if;
  end loop;
end $u$;
delete from public._functions_before where migration = 3907;
notify pgrst, 'reload schema';
