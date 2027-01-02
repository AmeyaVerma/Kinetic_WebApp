-- Phase 11 follow-up (Ameya's decision): a month close locks only bookings that are fully closed and dated in that month. Only an Admin
-- can unlock one booking, with a reason, and it is audited. NOT applied until Ameya says yes in the DEV chat.
alter table public.ff_shipments add column if not exists period_unlocked_at timestamptz, add column if not exists period_unlocked_by text, add column if not exists period_unlock_reason text;

create or replace function public.tg_period_lock() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_old date; v_new date; v_tenant uuid;
begin
  if tg_table_name = 'invoices' then
    if tg_op <> 'INSERT' then v_old := coalesce(old.invoice_date, old.created_at::date); v_tenant := old.tenant_id; end if;
    if tg_op <> 'DELETE' then v_new := coalesce(new.invoice_date, new.created_at::date); v_tenant := new.tenant_id; end if;
  elsif tg_table_name = 'ff_shipments' then
    -- a booking is locked once it is finished (closed) and was made inside a closed period; a live shipment is never frozen mid-voyage
    if tg_op <> 'INSERT' and coalesce(old.lc_closed, false) and old.period_unlocked_at is null then v_old := old.created_at::date; v_tenant := old.tenant_id; end if;
    if tg_op = 'UPDATE' and coalesce(new.lc_closed, false) and coalesce(old.lc_closed, false) and old.period_unlocked_at is null then v_new := new.created_at::date; end if;
  elsif tg_table_name = 'soa_giveback' then
    select m.month, m.tenant_id into v_old, v_tenant from public.soa_months m where m.id = case when tg_op = 'INSERT' then new.soa_id else old.soa_id end;
    v_new := v_old;
  end if;
  if tg_op = 'UPDATE' and tg_table_name = 'ff_shipments' and (old.deleted_at is distinct from new.deleted_at) then v_new := null; end if;
  if (v_old is not null and public.period_is_closed(v_tenant, v_old)) or (v_new is not null and public.period_is_closed(v_tenant, v_new)) then
    raise exception 'This record is dated in a closed period. Ask an Admin to reopen the period first.' using errcode = 'restrict_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- the unlock columns change only through the two functions, never by a direct update
create or replace function public.guard_unlock_cols() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is not null and coalesce(current_setting('app.unlock_fn', true), '') <> '1' and (new.period_unlocked_at, new.period_unlocked_by, new.period_unlock_reason) is distinct from (old.period_unlocked_at, old.period_unlocked_by, old.period_unlock_reason) then
    raise exception 'A booking is unlocked only by an Admin, with a reason.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_unlock_cols on public.ff_shipments;
create trigger aa_guard_unlock_cols before update on public.ff_shipments for each row execute function public.guard_unlock_cols();


create or replace function public.unlock_booking(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_me text; n integer;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can unlock a locked booking.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to unlock a booking.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.unlock_fn', '1', true);
  update public.ff_shipments set period_unlocked_at = now(), period_unlocked_by = coalesce(v_me, 'Admin'), period_unlock_reason = trim(p_reason)
   where id = p_id and tenant_id = public.auth_tenant_id() and period_unlocked_at is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'That booking does not exist or is already unlocked.' using errcode = 'no_data_found'; end if;
  perform public.audit_event('BOOKING_UNLOCKED', 'ff_shipments', p_id, jsonb_build_object('reason', trim(p_reason)));
end $$;
revoke all on function public.unlock_booking(uuid, text) from public, anon;
grant execute on function public.unlock_booking(uuid, text) to authenticated;

create or replace function public.relock_booking(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can lock a booking again.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.unlock_fn', '1', true);
  update public.ff_shipments set period_unlocked_at = null, period_unlocked_by = null, period_unlock_reason = null where id = p_id and tenant_id = public.auth_tenant_id() and period_unlocked_at is not null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'That booking is not unlocked.' using errcode = 'no_data_found'; end if;
  perform public.audit_event('BOOKING_RELOCKED', 'ff_shipments', p_id, '{}'::jsonb);
end $$;
revoke all on function public.relock_booking(uuid) from public, anon;
grant execute on function public.relock_booking(uuid) to authenticated;
