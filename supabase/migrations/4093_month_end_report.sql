-- kr/171: the month-end MD report (January change 41), RKS and Kinetic. On the 1st the ERP keeps what every figure of the report is worked out from, as it stands that day,
-- so the PDF of a month reads the same whenever it is downloaded. Nothing is mailed. Admins only.
set local lock_timeout = '5s';
do $$ begin
  if exists (select 1 from public._functions_before where migration = 4093) then raise exception '4093 has already been run'; end if;
  if to_regprocedure('public.targets_save(text, jsonb)') is null then raise exception 'Run 4092 first.'; end if;
end $$;

create table public.md_reports (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  month date not null check (month = date_trunc('month', month)::date),
  data jsonb not null default '{}'::jsonb,
  -- set once every part is in; a report without it is not finished and is not shown
  made_at timestamptz,
  made_by uuid,
  made_by_name text,
  primary key (tenant_id, month)
);
alter table public.md_reports enable row level security;
revoke all on public.md_reports from public, anon, authenticated;

create function public._md_report_parts() returns text[] language sql immutable set search_path = 'public' as $f$
  select array['company', 'customers', 'money', 'agents', 'soa', 'rates', 'report', 'over', 'settings', 'funds'] $f$;

-- One part, read by the same function its page reads it with, for whoever is signed in (or stands in, below).
create function public._md_report_part(p_month date, p_part text) returns jsonb language plpgsql security definer set search_path = 'public' as $f$
declare v_from date := (p_month - interval '12 months')::date;
begin
  return case p_part
    when 'company' then public.company_figures(v_from)
    when 'customers' then public.customer_figures(v_from)
    when 'money' then public.money_figures(p_month)
    when 'agents' then public.agent_figures()
    when 'soa' then public.agent_soa_net()
    when 'rates' then public.rates_board()
    when 'report' then public.report_figures()
    when 'over' then (select coalesce(jsonb_agg(to_jsonb(o)), '[]'::jsonb) from public.line_over_payable() o)
    when 'settings' then (select coalesce(jsonb_agg(to_jsonb(a)), '[]'::jsonb) from public.admin_figures_read() a)
    when 'funds' then public.md_company_report()
  end;
end $f$;

-- The months a report can be made of: those that have ended, none older than a year.
create function public._md_report_month(p_month date) returns date language plpgsql stable set search_path = 'public' as $f$
declare v_now date := date_trunc('month', now() at time zone 'Asia/Kolkata')::date; v_m date := date_trunc('month', p_month)::date;
begin
  if v_m is null or v_m >= v_now then raise exception 'The report of a month is made once the month has ended.' using errcode = 'invalid_parameter_value'; end if;
  if v_m < (v_now - interval '12 months')::date then raise exception 'A report can be made of the last 12 months only.' using errcode = 'invalid_parameter_value'; end if;
  return v_m;
end $f$;

-- An Admin makes a month that was not kept on its 1st. One part per call, so no call is long; the last one finishes the report. A finished report is never changed.
create function public.md_report_make(p_month date, p_part text) returns boolean language plpgsql security definer set search_path = 'public' as $f$
declare v_t uuid := public._rates_admin(); v_m date := public._md_report_month(p_month); v_part jsonb; v_done boolean;
begin
  if p_part is null or not p_part = any (public._md_report_parts()) then raise exception 'This is not a part of the report.' using errcode = 'invalid_parameter_value'; end if;
  if exists (select 1 from public.md_reports r where r.tenant_id = v_t and r.month = v_m and r.made_at is not null) then return true; end if;
  v_part := public._md_report_part(v_m, p_part);
  insert into public.md_reports as r (tenant_id, month, data) values (v_t, v_m, jsonb_build_object(p_part, v_part))
    -- 'company' comes first and starts afresh, so parts left over from another day never mix into a report
    on conflict (tenant_id, month) do update set data = case when p_part = 'company' then excluded.data else r.data || excluded.data end where r.made_at is null;
  update public.md_reports r set made_at = now(), made_by = auth.uid(), made_by_name = (select p.name from public.profiles p where p.id = auth.uid())
   where r.tenant_id = v_t and r.month = v_m and r.made_at is null and r.data ?& public._md_report_parts() and r.data #>> '{company,today}' = (now() at time zone 'Asia/Kolkata')::date::text;
  return exists (select 1 from public.md_reports r where r.tenant_id = v_t and r.month = v_m and r.made_at is not null);
end $f$;

create function public.md_report_list() returns jsonb language plpgsql stable security definer set search_path = 'public' as $f$
declare v_t uuid := public._rates_admin(); v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  return jsonb_build_object('today', v_today,
    'first', date_trunc('month', least(
      (select min(s.created_at at time zone 'Asia/Kolkata') from public.ff_shipments s where s.tenant_id = v_t and s.deleted_at is null and not coalesce(s.is_test, false)),
      (select min(coalesce(b.booking_date::timestamp, b.created_at at time zone 'Asia/Kolkata')) from public.bookings b where b.tenant_id = v_t and not coalesce(b.voided, false)),
      (select min(i.invoice_date)::timestamp from public.invoices i where i.tenant_id = v_t and i.type = 'AR' and i.deleted_at is null and not coalesce(i.is_test, false))))::date,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('month', r.month, 'at', r.made_at, 'by', r.made_by_name) order by r.month desc) from public.md_reports r where r.tenant_id = v_t and r.made_at is not null), '[]'::jsonb));
end $f$;

create function public.md_report_read(p_month date) returns jsonb language plpgsql stable security definer set search_path = 'public' as $f$
declare v_t uuid := public._rates_admin();
begin
  return (select jsonb_build_object('month', r.month, 'at', r.made_at, 'by', r.made_by_name, 'data', r.data) from public.md_reports r where r.tenant_id = v_t and r.month = date_trunc('month', p_month)::date and r.made_at is not null);
end $f$;

-- The job. It stands in for an active Admin of each company, for this transaction only, so every figure is read through the same gate as on the pages. Nobody's own sign-in is touched.
create function public.md_reports_month_end() returns integer language plpgsql security definer set search_path = 'public' as $f$
declare v_m date := (date_trunc('month', now() at time zone 'Asia/Kolkata') - interval '1 month')::date; x record; v_data jsonb; p text; v_n integer := 0;
begin
  for x in select t.id, (select m.user_id from public.memberships m join public.profiles a on a.id = m.user_id and a.status = 'Active' where m.tenant_id = t.id and m.role = 'admin' order by m.created_at, m.user_id limit 1) who
             from public.tenants t where public._rks_pay_rules(t.id) and not exists (select 1 from public.md_reports r where r.tenant_id = t.id and r.month = v_m and r.made_at is not null) loop
    continue when x.who is null;
    begin
      perform set_config('request.jwt.claims', json_build_object('sub', x.who, 'role', 'authenticated')::text, true);
      perform set_config('app.auth_tenant_c', public._auth_cache_key() || chr(30) || x.id::text, true);
      perform set_config('app.auth_role_c', public._auth_cache_key() || chr(30) || 'admin', true);
      if public._rates_admin() is distinct from x.id then raise exception 'The wrong company was read.'; end if;
      v_data := '{}'::jsonb;
      foreach p in array public._md_report_parts() loop v_data := v_data || jsonb_build_object(p, public._md_report_part(v_m, p)); end loop;
      insert into public.md_reports (tenant_id, month, data, made_at) values (x.id, v_m, v_data, now())
        on conflict (tenant_id, month) do update set data = excluded.data, made_at = excluded.made_at where md_reports.made_at is null;
      v_n := v_n + 1;
    exception when others then
      -- the other company's report is still made; this one is tried again on the next of the first five days, or made by an Admin
      raise warning 'Month-end report of %: %', x.id, sqlerrm;
    end;
  end loop;
  perform set_config('request.jwt.claims', '', true), set_config('app.auth_tenant_c', '', true), set_config('app.auth_role_c', '', true);
  return v_n;
end $f$;

revoke all on function public._md_report_parts(), public._md_report_part(date, text), public._md_report_month(date), public.md_report_make(date, text), public.md_report_list(), public.md_report_read(date), public.md_reports_month_end() from public, anon, authenticated;
grant execute on function public.md_report_make(date, text), public.md_report_list(), public.md_report_read(date) to authenticated;

-- 1:37 UTC = 7:07 in India, on the 1st; the four days after only make what is still missing
do $$ begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then perform cron.schedule('md-month-end', '37 1 1-5 * *', 'select public.md_reports_month_end()'); end if;
end $$;

insert into public._functions_before (migration, signature, body) values (4093, '(done)', 'select 1');
notify pgrst, 'reload schema';
