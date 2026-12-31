-- A second run stops here and changes nothing; 3921_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3921 and signature = '(done)') then raise exception '3921 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3921 (Siddharth, 31 Dec 2026, "Build other billing"): our own cost on a job order, taken off its margin. Only an Admin reads it or writes it: no tick on the access page gives it to anyone else.
-- It is on no invoice, no statement and no paper. Entries are taken off with a reason and stay in the table. Nothing that is there is changed.
create table public.cfs_other_billing (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), job_order_id uuid not null references public.cfs_job_orders(id),
  spent_on date not null, detail text not null check (length(btrim(detail)) between 2 and 200), paid_to text check (length(paid_to) <= 200),
  per text not null check (per in ('container', 'job')), qty numeric(8, 0) not null check (qty > 0), rate numeric(14, 2) not null check (rate > 0), amount numeric(16, 2) generated always as (round(qty * rate, 2)) stored,
  paid_on date, note text check (length(note) <= 500),
  created_at timestamptz not null default now(), created_by uuid, created_by_name text, updated_at timestamptz not null default now(), updated_by_name text,
  removed_at timestamptz, removed_by_name text, remove_reason text);
create index cfs_other_billing_jo on public.cfs_other_billing (job_order_id) where removed_at is null;
create index cfs_other_billing_tenant on public.cfs_other_billing (tenant_id);
alter table public.cfs_other_billing enable row level security;
revoke all on public.cfs_other_billing from public, anon, authenticated;
grant select on public.cfs_other_billing to authenticated;
create policy "cfs other billing admin read" on public.cfs_other_billing for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_fedrex_tenant(public.auth_tenant_id()) and public.is_admin()));
create trigger cfs_other_billing_audit after insert or update or delete on public.cfs_other_billing for each row execute function public.audit_row_change();

create function public.cfs_other_billing_save(p jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); v_id uuid := nullif(p->>'id', '')::uuid; v_jo uuid := nullif(p->>'job_order_id', '')::uuid; j public.cfs_job_orders; me text; td date := (now() at time zone 'Asia/Kolkata')::date;
  v_on date := nullif(p->>'spent_on', '')::date; v_paid date := nullif(p->>'paid_on', '')::date; v_qty numeric := nullif(p->>'qty', '')::numeric; v_rate numeric := nullif(p->>'rate', '')::numeric;
begin
  if t is null or not public.is_fedrex_tenant(t) or public.is_admin() is not true then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_id is not null then
    select job_order_id into v_jo from public.cfs_other_billing where id = v_id and tenant_id = t and removed_at is null for update;
    if not found then raise exception 'This entry is not there any more. Reload the page.'; end if;
  end if;
  select * into j from public.cfs_job_orders where id = v_jo and tenant_id = t;
  if not found then raise exception 'This job order was not found.'; end if;
  if j.cancelled_at is not null then raise exception 'This job order is cancelled.'; end if;
  if v_on is null then raise exception 'Give the date.'; end if;
  if v_on > td or v_paid > td then raise exception 'The date is in the future.'; end if;
  if v_on < date '2020-01-01' or v_paid < date '2020-01-01' then raise exception 'Check the year of the date.'; end if;
  if length(btrim(coalesce(p->>'detail', ''))) < 2 then raise exception 'Write what it is for.'; end if;
  if v_qty is null or v_qty <> trunc(v_qty) or v_qty not between 1 and 9999 then raise exception 'The quantity is a whole number from 1.'; end if;
  if v_rate is null or not (v_rate > 0 and v_rate < 100000000) or v_rate <> round(v_rate, 2) then raise exception 'Type an amount above zero, with at most two decimals.'; end if;
  if coalesce(p->>'per', '') not in ('container', 'job') then raise exception 'Choose per container or for the whole job order.'; end if;
  if p->>'per' = 'job' then v_qty := 1; end if;
  select name into me from public.profiles where id = auth.uid();
  if v_id is null then
    insert into public.cfs_other_billing (tenant_id, job_order_id, spent_on, detail, paid_to, per, qty, rate, paid_on, note, created_by, created_by_name)
    values (t, v_jo, v_on, btrim(p->>'detail'), nullif(btrim(p->>'paid_to'), ''), p->>'per', v_qty, v_rate, v_paid, nullif(btrim(p->>'note'), ''), auth.uid(), me) returning id into v_id;
  else
    update public.cfs_other_billing set spent_on = v_on, detail = btrim(p->>'detail'), paid_to = nullif(btrim(p->>'paid_to'), ''), per = p->>'per', qty = v_qty, rate = v_rate, paid_on = v_paid, note = nullif(btrim(p->>'note'), ''), updated_at = now(), updated_by_name = me where id = v_id;
  end if;
  return v_id;
end $f$;

create function public.cfs_other_billing_remove(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id();
begin
  if t is null or not public.is_fedrex_tenant(t) or public.is_admin() is not true then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write the reason.'; end if;
  update public.cfs_other_billing set removed_at = now(), removed_by_name = (select name from public.profiles where id = auth.uid()), remove_reason = btrim(p_reason) where id = p_id and tenant_id = t and removed_at is null;
  if not found then raise exception 'This entry is not there any more. Reload the page.'; end if;
end $f$;
revoke all on function public.cfs_other_billing_save(jsonb), public.cfs_other_billing_remove(uuid, text) from public, anon, authenticated;
grant execute on function public.cfs_other_billing_save(jsonb), public.cfs_other_billing_remove(uuid, text) to authenticated;
insert into public._functions_before (migration, signature, body) values (3921, '(done)', '');
notify pgrst, 'reload schema';
