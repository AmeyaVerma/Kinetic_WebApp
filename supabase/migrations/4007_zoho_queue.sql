-- 4007 (kr/022): one push at a time per invoice or bill, and a queue for when Zoho Books does not answer.
--  * zoho_push_locks: a second press while a push is running is refused, so Zoho never gets the same invoice twice. A lock left behind ends after 3 minutes.
--  * zoho_health: after 3 failed calls in a row a company's Zoho calls pause for 5 minutes, then 10, 20 and 30 at most, until one works again.
--  * zoho_push_queue: a push asked for while Zoho is down is kept and sent when Zoho is back, as the person who asked, with all rules checked again.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $once$ begin if exists (select 1 from public._functions_before where migration = 4007) then raise exception '4007 has already been run. Nothing was changed.'; end if; end $once$;
insert into public._functions_before (migration, signature, body)
select 4007, p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p
 where p.oid in ('public.zoho_begin_push(uuid)'::regprocedure, 'public.zoho_begin_bill(uuid,text,text)'::regprocedure, 'public.record_zoho_push(uuid,text,text,text,text)'::regprocedure);

create table public.zoho_push_locks (
  ref_id uuid primary key, kind text not null check (kind in ('invoice', 'bill')), token uuid not null default gen_random_uuid(),
  started_by uuid, started_at timestamptz not null default clock_timestamp());
create table public.zoho_health (
  tenant_id uuid primary key references public.tenants(id) on delete cascade, fail_count int not null default 0,
  paused_until timestamptz, down_since timestamptz, last_error text, last_ok_at timestamptz);
create table public.zoho_push_queue (
  ref_id uuid primary key, tenant_id uuid not null references public.tenants(id) on delete cascade, kind text not null check (kind in ('invoice', 'bill')),
  again boolean not null default false, contact_id text, asked_by uuid not null, asked_at timestamptz not null default now(), tries int not null default 0, last_try_at timestamptz, last_error text);
create index zoho_push_queue_tenant on public.zoho_push_queue (tenant_id, asked_at);
alter table public.zoho_push_locks enable row level security;
alter table public.zoho_health enable row level security;
alter table public.zoho_push_queue enable row level security;
revoke all on public.zoho_push_locks, public.zoho_health, public.zoho_push_queue from public, anon, authenticated;
grant all on public.zoho_push_locks, public.zoho_health, public.zoho_push_queue to service_role;
grant select on public.zoho_health, public.zoho_push_queue to authenticated;
create policy read_zoho_health on public.zoho_health for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.zoho.use', false)));
create policy read_zoho_push_queue on public.zoho_push_queue for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.zoho.use', false)));

create function public._zoho_push_lock(p_kind text, p_id uuid) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v uuid;
begin
  insert into public.zoho_push_locks as l (ref_id, kind, started_by) values (p_id, p_kind, auth.uid())
  on conflict (ref_id) do update set token = gen_random_uuid(), started_by = excluded.started_by, started_at = clock_timestamp() where l.started_at < clock_timestamp() - interval '3 minutes'
  returning l.token into v;
  if v is null then raise exception 'This % is being sent to Zoho right now. Wait a moment and look again.', p_kind using errcode = 'restrict_violation'; end if;
  return v;
end $$;

do $do$
declare d text; n text;
begin
  -- invoice: the lock is taken before the invoice is read, so a push that waited reads what the first one saved
  d := pg_get_functiondef('public.zoho_begin_push(uuid)'::regprocedure);
  n := replace(d, $a$v_missing text[] := '{}'; v_bad int;$a$, $b$v_missing text[] := '{}'; v_bad int; v_lock uuid;$b$);
  n := replace(n, $a$  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp;
  if not found$a$, $b$  perform 1 from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp;
  if found then v_lock := public._zoho_push_lock('invoice', p_id); end if; -- 4007
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp;
  if not found$b$);
  n := replace(n, $a$return jsonb_build_object('invoice', to_jsonb(inv),$a$, $b$return jsonb_build_object('lock', v_lock, 'invoice', to_jsonb(inv),$b$);
  if (length(n) - length(replace(n, 'v_lock', ''))) / 6 <> 3 then raise exception '4007: zoho_begin_push is not as expected.'; end if;
  execute n;
  d := pg_get_functiondef('public.zoho_begin_bill(uuid,text,text)'::regprocedure);
  n := replace(d, $a$v_me text; v_missing text[] := '{}';$a$, $b$v_me text; v_missing text[] := '{}'; v_lock uuid;$b$);
  n := replace(n, $a$  select * into b from public.vendor_bills where id = p_bill and tenant_id = v_t;$a$, $b$  perform 1 from public.vendor_bills where id = p_bill and tenant_id = v_t;
  if found then v_lock := public._zoho_push_lock('bill', p_bill); end if; -- 4007
  select * into b from public.vendor_bills where id = p_bill and tenant_id = v_t;$b$);
  n := replace(n, $a$return jsonb_build_object('bill', to_jsonb(b),$a$, $b$return jsonb_build_object('lock', v_lock, 'bill', to_jsonb(b),$b$);
  if (length(n) - length(replace(n, 'v_lock', ''))) / 6 <> 3 then raise exception '4007: zoho_begin_bill is not as expected.'; end if;
  execute n;
  -- the answer to a push that belongs to no invoice was dropped without a word
  d := pg_get_functiondef('public.record_zoho_push(uuid,text,text,text,text)'::regprocedure);
  n := replace(d, $a$   where id = p_id and made_in_erp;$a$, $b$   where id = p_id and made_in_erp;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if; -- 4007$b$);
  if n = d then raise exception '4007: record_zoho_push is not as expected.'; end if;
  execute n;
end $do$;

-- just before the call that makes something in Zoho: is this push still the one that holds the lock? Then it has 3 fresh minutes.
create function public.zoho_push_hold(p_id uuid, p_token uuid) returns boolean language plpgsql security definer set search_path to 'public' as $$
begin
  update public.zoho_push_locks set started_at = clock_timestamp() where ref_id = p_id and token = p_token;
  return found;
end $$;
create function public.zoho_push_release(p_id uuid, p_token uuid) returns void language sql security definer set search_path to 'public' as $$
  delete from public.zoho_push_locks where ref_id = p_id and token = p_token $$;

create function public.zoho_health_note(p_tenant uuid, p_error text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if p_error is null then
    insert into public.zoho_health (tenant_id, last_ok_at) values (p_tenant, now())
    on conflict (tenant_id) do update set fail_count = 0, paused_until = null, down_since = null, last_error = null, last_ok_at = now();
  else
    insert into public.zoho_health as h (tenant_id, fail_count, down_since, last_error) values (p_tenant, 1, now(), left(p_error, 300))
    on conflict (tenant_id) do update set fail_count = h.fail_count + 1, down_since = coalesce(h.down_since, now()), last_error = excluded.last_error,
      paused_until = case when h.fail_count + 1 >= 3 then now() + least(30, 5 * power(2, least(h.fail_count - 2, 5))) * interval '1 minute' end;
  end if;
end $$;

create function public.zoho_queue_add(p_tenant uuid, p_kind text, p_id uuid, p_again boolean, p_contact text, p_user uuid, p_error text) returns void language sql security definer set search_path to 'public' as $$
  insert into public.zoho_push_queue as q (ref_id, tenant_id, kind, again, contact_id, asked_by, last_error) values (p_id, p_tenant, p_kind, coalesce(p_again, false), p_contact, p_user, left(p_error, 300))
  on conflict (ref_id) do update set again = excluded.again, contact_id = coalesce(excluded.contact_id, q.contact_id), asked_by = excluded.asked_by, last_error = excluded.last_error $$;
create function public.zoho_queue_done(p_id uuid) returns void language sql security definer set search_path to 'public' as $$ delete from public.zoho_push_queue where ref_id = p_id $$;

-- a queued push starts here: as the person who asked, in that company, through the same rules. Null = nothing left to send.
create function public.zoho_queue_begin(p_id uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare q public.zoho_push_queue%rowtype; v_claims text := current_setting('request.jwt.claims', true); v_headers text := current_setting('request.headers', true); v_out jsonb; v_code text; v_err text; v_name text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the Zoho link can do this.' using errcode = 'insufficient_privilege'; end if;
  update public.zoho_push_queue set tries = tries + 1, last_try_at = now() where ref_id = p_id returning * into q;
  if not found then return null; end if;
  -- it went to Zoho in the meantime, or it is not wanted any more
  if (q.kind = 'invoice' and not exists (select 1 from public.invoices i where i.id = q.ref_id and i.deleted_at is null and i.status not in ('Cancelled', 'Void') and (q.again or i.zoho_invoice_id is null)))
     or (q.kind = 'bill' and (not exists (select 1 from public.vendor_bills b where b.id = q.ref_id) or exists (select 1 from public.zoho_bills z where z.bill_id = q.ref_id and z.zoho_bill_id is not null))) then
    delete from public.zoho_push_queue where ref_id = p_id;
    return null;
  end if;
  select portal_code into v_code from public.tenants where id = q.tenant_id;
  select name into v_name from public.profiles where id = q.asked_by;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', q.asked_by, 'role', 'authenticated')::text, true);
  perform set_config('request.headers', case when v_code is null then '{}' else jsonb_build_object('x-sd-company', v_code)::text end, true);
  begin
    if auth.uid() is distinct from q.asked_by or public.auth_tenant_id() is distinct from q.tenant_id then raise exception 'The person who asked for this cannot open this company any more.' using errcode = 'insufficient_privilege'; end if;
    if q.kind = 'invoice' then v_out := public.zoho_begin_push(q.ref_id); else v_out := public.zoho_begin_bill(q.ref_id, q.contact_id); end if;
  exception when others then v_err := sqlerrm;
  end;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  perform set_config('request.headers', coalesce(v_headers, ''), true);
  if v_err like '%being sent to Zoho right now%' then return jsonb_build_object('busy', true); end if;
  if v_err is not null then return jsonb_build_object('refused', v_err); end if;
  return v_out || jsonb_build_object('by', v_name);
end $$;

-- a queued push that the rules or Zoho refused: off the queue, with the reason on the invoice, as when it is pressed by hand
create function public.zoho_queue_refused(p_id uuid, p_error text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Only the Zoho link can do this.' using errcode = 'insufficient_privilege'; end if;
  update public.invoices set zoho_last_error = left(p_error, 400), zoho_last_error_at = now() where id = p_id and exists (select 1 from public.zoho_push_queue q where q.ref_id = p_id and q.kind = 'invoice');
  update public.zoho_bills set attachment_note = left('Not sent to Zoho: ' || p_error, 400) where bill_id = p_id and zoho_bill_id is null;
  delete from public.zoho_push_queue where ref_id = p_id;
end $$;

-- every 5 minutes: only when something waits for a company whose Zoho is not paused right now
create function public.zoho_queue_tick() returns integer language plpgsql security definer set search_path to 'public' as $$
declare n int; v_key text; v_url text;
begin
  select count(*) into n from public.zoho_push_queue q join public.zoho_connections c on c.tenant_id = q.tenant_id and c.connected
    left join public.zoho_health h on h.tenant_id = q.tenant_id where coalesce(h.paused_until, '-infinity') <= now();
  if n = 0 or to_regnamespace('net') is null then return n; end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'zoho_cron_key' limit 1;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'zoho_function_url' limit 1;
  if v_key is null or v_url is null then return n; end if;
  perform net.http_post(url := v_url, headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'), body := jsonb_build_object('action', 'queue_run'), timeout_milliseconds := 30000);
  return n;
end $$;

revoke all on function public._zoho_push_lock(text, uuid), public.zoho_push_hold(uuid, uuid), public.zoho_push_release(uuid, uuid), public.zoho_health_note(uuid, text),
  public.zoho_queue_add(uuid, text, uuid, boolean, text, uuid, text), public.zoho_queue_done(uuid), public.zoho_queue_begin(uuid), public.zoho_queue_refused(uuid, text), public.zoho_queue_tick() from public, anon, authenticated;
grant execute on function public.zoho_push_hold(uuid, uuid), public.zoho_push_release(uuid, uuid), public.zoho_health_note(uuid, text),
  public.zoho_queue_add(uuid, text, uuid, boolean, text, uuid, text), public.zoho_queue_done(uuid), public.zoho_queue_begin(uuid), public.zoho_queue_refused(uuid, text) to service_role;

do $do$ begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then perform cron.schedule('zoho-queue', '*/5 * * * *', 'select public.zoho_queue_tick()'); end if;
end $do$;

insert into public._functions_before (migration, signature, body) values (4007, '(done)', 'select 1');
notify pgrst, 'reload schema';
