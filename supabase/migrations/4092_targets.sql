-- kr/169: targets of a month or a financial year (January change 37). Kept in admin_figures (4084), typed by an Admin, all of one period in one save.
set local lock_timeout = '5s';
do $$ begin
  if exists (select 1 from public._functions_before where migration = 4092) then raise exception '4092 has already been run'; end if;
  if to_regprocedure('public.report_figures()') is null then raise exception 'Run 4091 first.'; end if;
end $$;

alter table public.admin_figures drop constraint admin_figures_key_check;
alter table public.admin_figures add constraint admin_figures_key_check check (key in ('target_margin', 'margin_floor', 'target_teu', 'target_profit', 'target_invoices', 'target_customer_teu', 'credit_limit'));

-- p_period: '2027-01' or 'fy2026'. p_rows: [{key, who, value}]; who only for a customer's target (the customer's id, or the name as it is matched); a null value takes the target away.
create function public.targets_save(p_period text, p_rows jsonb) returns void language plpgsql security definer set search_path = 'public' as $f$
declare x record;
begin
  perform public._rates_admin();
  if p_period is null or p_period !~ '^(fy20\d\d|20\d\d-(0[1-9]|1[0-2]))$' then raise exception 'Choose a month or a financial year for the targets.' using errcode = 'invalid_parameter_value'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 2000 then raise exception 'Nothing to save.' using errcode = 'invalid_parameter_value'; end if;
  for x in select r ->> 'key' k, nullif(btrim(r ->> 'who'), '') who, nullif(btrim(r ->> 'value'), '')::numeric v from jsonb_array_elements(p_rows) r loop
    if x.k is null or x.k not in ('target_teu', 'target_profit', 'target_invoices', 'target_customer_teu') or (x.k = 'target_customer_teu') is distinct from (x.who is not null) then raise exception 'This is not a target.' using errcode = 'invalid_parameter_value'; end if;
    if x.v > 1000000000 then raise exception 'This target is too large.' using errcode = 'check_violation'; end if;
    perform public.admin_figure_save(x.k, p_period || coalesce('|' || left(x.who, 200), ''), nullif(x.v, 0));
  end loop;
end $f$;
revoke all on function public.targets_save(text, jsonb) from public, anon, authenticated;
grant execute on function public.targets_save(text, jsonb) to authenticated;
insert into public._functions_before (migration, signature, body) values (4092, '(done)', 'select 1');
notify pgrst, 'reload schema';
