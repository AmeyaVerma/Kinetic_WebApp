-- 3413 (F199): the two hourly Zoho jobs need 5 to 12 seconds and the database stopped waiting after 5, so every run was noted as "timed out" although it finished.
-- They now get 30 seconds. And a real failure is told: zoho_jobs_late() answers when no Zoho job of the company has finished well for two hours.
insert into public._functions_before (migration, signature, body) select 3413, s, pg_get_functiondef(s::regprocedure)
  from unnest(array['public.zoho_hourly_status()', 'public.zoho_books_tick()']) s on conflict do nothing;

create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn);
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception '3413: % is not as expected near: %', p_fn, left(p_old, 60); end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.swap('public.zoho_hourly_status()', $a$body := jsonb_build_object('action', 'status_sweep'))$a$, $a$body := jsonb_build_object('action', 'status_sweep'), timeout_milliseconds := 30000)$a$);
select pg_temp.swap('public.zoho_books_tick()', 'timeout_milliseconds := 5000', 'timeout_milliseconds := 30000');

-- Null when all is well, when Zoho was never connected or was switched off on purpose, or when the reader is neither an Admin nor the person who works with Zoho. Otherwise the last good time and why.
create or replace function public.zoho_jobs_late() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_ok timestamptz; v_err text; v_err_at timestamptz; c public.zoho_connections%rowtype;
begin
  if v_t is null or not (public.is_admin() or public.can('acc.zoho.use')) then return null; end if;
  -- a connection somebody switched off carries no error; one that a failed test marked as off does, and then the jobs stand still
  select * into c from public.zoho_connections where tenant_id = v_t and (connected or nullif(btrim(last_error), '') is not null);
  if not found then return null; end if;
  select greatest(c.last_status_read_at, max(r.finished_at) filter (where r.error is null), (select s.last_ok_at from public.zoho_books_state s where s.tenant_id = v_t)) into v_ok
    from public.zoho_books_runs r where r.tenant_id = v_t;
  if v_ok > now() - interval '2 hours' then return null; end if;
  -- no job runs for this company at all: nothing can be late
  if v_ok is null and (not c.connected or not public.zoho_books_tenant_on(v_t)) then return null; end if;
  select s.last_error, s.last_error_at into v_err, v_err_at from public.zoho_books_state s where s.tenant_id = v_t;
  return jsonb_build_object('last_ok', v_ok, 'reason', case when not c.connected then left(c.last_error, 200) when v_err_at > coalesce(v_ok, '-infinity') then left(v_err, 200) end);
end $$;
revoke all on function public.zoho_jobs_late() from public, anon;
grant execute on function public.zoho_jobs_late() to authenticated;
