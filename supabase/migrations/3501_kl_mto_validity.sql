-- A second run stops here and changes nothing; 3501_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3501 and signature = '(done)') then raise exception '3501 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
/* Kinetic BL maker (kbl), decision D5. Until when the MTO certificate and its insurance are valid, for Kinetic only.
   Admins are told 90 and 30 days before, and once when it has expired. After expiry no House BL is issued, unless an Admin passes that BL with a reason.
   No date saved: a reminder to the Admins once a month, never a block. */
alter table public.company_settings add column if not exists mto_valid_till date, add column if not exists mto_insurance_till date;
grant select (mto_valid_till, mto_insurance_till) on public.company_settings to authenticated, service_role;

create table if not exists public.kl_bl_passes (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id) on delete cascade, bl_id uuid not null references public.bls(id) on delete cascade,
  what text not null check (what in ('mto')), reason text not null, passed_by uuid, passed_by_name text, passed_at timestamptz not null default now());
create index if not exists kl_bl_passes_bl on public.kl_bl_passes (bl_id);
alter table public.kl_bl_passes enable row level security;
revoke all on public.kl_bl_passes from public, anon, authenticated;
create or replace trigger kl_bl_passes_audit after insert or update or delete on public.kl_bl_passes for each row execute function public.audit_row_change();

create table if not exists public.kl_mto_reminders (tenant_id uuid not null references public.tenants(id) on delete cascade, key text not null, sent_at timestamptz not null default now(), primary key (tenant_id, key));
alter table public.kl_mto_reminders enable row level security;
revoke all on public.kl_mto_reminders from public, anon, authenticated;

create or replace function public._kl_mto_problem(p_tenant uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select nullif(string_agg(x.what || ' expired on ' || to_char(x.d, 'DD Mon YYYY') || '.', ' ' order by x.n), '') || ' No BL is issued until the new date is saved in Company settings; an Admin can pass one BL with a reason.'
    from public.company_settings c cross join lateral (values (1, 'The MTO certificate', c.mto_valid_till), (2, 'The MTO insurance', c.mto_insurance_till)) x(n, what, d)
   where c.tenant_id = p_tenant and public.kl_tenant(p_tenant) and x.d < (now() at time zone 'Asia/Kolkata')::date $$;
revoke all on function public._kl_mto_problem(uuid) from public, anon, authenticated;

create or replace function public.tg_kl_bl_mto_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v text;
begin
  if new.role <> 'House' or coalesce(new.bl_type, 'Draft') = 'Draft' or new.status <> 'Issued' or not public.kl_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'UPDATE' and old.status in ('Issued', 'Released') then return new; end if;
  v := public._kl_mto_problem(new.tenant_id);
  if v is not null and not exists (select 1 from public.kl_bl_passes p where p.bl_id = new.id and p.what = 'mto') then raise exception '%', v using errcode = 'restrict_violation'; end if;
  return new;
end $$;
revoke all on function public.tg_kl_bl_mto_guard() from public, anon, authenticated;
create or replace trigger zx_kl_bl_mto_guard before insert or update of status on public.bls for each row execute function public.tg_kl_bl_mto_guard();

create or replace function public.kl_bl_pass_mto(p_bl uuid, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
declare l record; v_name text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can pass a BL after the MTO date.' using errcode = 'insufficient_privilege'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Write the reason.' using errcode = 'restrict_violation'; end if;
  select b.id, b.tenant_id, b.status into l from public.bls b where b.id = p_bl and b.tenant_id = public.auth_tenant_id();
  if not found or not public.kl_tenant(l.tenant_id) then raise exception 'That BL does not exist.' using errcode = 'no_data_found'; end if;
  if l.status <> 'Draft' then raise exception 'This BL is already %.', lower(l.status); end if;
  if public._kl_mto_problem(l.tenant_id) is null then raise exception 'The MTO papers are not stopping this BL.'; end if;
  select name into v_name from public.profiles where id = auth.uid();
  insert into public.kl_bl_passes (tenant_id, bl_id, what, reason, passed_by, passed_by_name) values (l.tenant_id, l.id, 'mto', trim(p_reason), auth.uid(), v_name);
end $$;
revoke all on function public.kl_bl_pass_mto(uuid, text) from public, anon; grant execute on function public.kl_bl_pass_mto(uuid, text) to authenticated;

/* once a day; each reminder goes out once for each date */
create or replace function public.kl_mto_remind() returns integer language plpgsql security definer set search_path to 'public' as $$
declare r record; v_key text; v_title text; n int := 0; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_left int;
begin
  for r in select c.tenant_id, x.what, x.d from public.company_settings c cross join lateral (values ('MTO certificate', c.mto_valid_till), ('MTO insurance', c.mto_insurance_till)) x(what, d) where public.kl_tenant(c.tenant_id) loop
    v_left := r.d - v_today; v_key := null;
    if r.d is null then v_key := r.what || ':empty:' || to_char(v_today, 'YYYY-MM'); v_title := r.what || ': no valid-till date saved';
    elsif v_left < 0 then v_key := r.what || ':' || r.d || ':over'; v_title := r.what || ' expired on ' || to_char(r.d, 'DD Mon YYYY') || '. No BL can be issued';
    elsif v_left <= 30 then v_key := r.what || ':' || r.d || ':30'; v_title := r.what || ' ends in ' || v_left || case when v_left = 1 then ' day' else ' days' end || ', on ' || to_char(r.d, 'DD Mon YYYY');
    elsif v_left <= 90 then v_key := r.what || ':' || r.d || ':90'; v_title := r.what || ' ends in ' || v_left || ' days, on ' || to_char(r.d, 'DD Mon YYYY'); end if;
    if v_key is null then continue; end if;
    insert into public.kl_mto_reminders (tenant_id, key) values (r.tenant_id, v_key) on conflict do nothing;
    if found then perform public.notify_admins(r.tenant_id, 'mto_validity', v_title, 'Save the new date in Company settings.', '/master/company'); n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function public.kl_mto_remind() from public, anon, authenticated;
select cron.schedule('kl-mto-remind', '37 3 * * *', 'select public.kl_mto_remind()'); -- 9:07 in India

insert into public._functions_before (migration, signature, body) values (3501, '(done)', 'select 1');
