-- A second run stops here and changes nothing; 3926_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3926 and signature = '(done)') then raise exception '3926 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3926 (Siddharth, 1 Jan 2027): "the system should take the storage paid till date, and a further storage invoice takes its days from that date". The date is worked out from the invoices and payments each time, never stored,
-- so a voided payment, a cancelled invoice or a credit moves it back by itself.
create function public._cfs_inv_open(i public.cfs_invoices) returns numeric language sql stable security definer set search_path = public as $f$
  select i.total - i.paid_amount - coalesce((select sum(case when k.kind = 'credit' then k.total else -k.total end) from public.cfs_notes k where k.invoice_id = i.id and k.status = 'approved'), 0) $f$;
revoke all on function public._cfs_inv_open(public.cfs_invoices) from public, anon, authenticated;
-- this row charges storage (papers from before 3924 have no paid days: by the amount)
create function public._cfs_storage_charged(r public.cfs_invoice_containers) returns boolean language sql immutable set search_path = public as $f$
  select r.storage_to is not null and coalesce(r.paid_days > 0, coalesce(r.storage_charges, 0) > 0) $f$;
revoke all on function public._cfs_storage_charged(public.cfs_invoice_containers) from public, anon, authenticated;

/* per container on a job order that is not closed: last free day, billed till, paid till, and the storage paper that is not paid in full */
create function public.cfs_storage_till(p_jo uuid default null) returns table (container_id uuid, free_till date, billed_till date, paid_till date, open_id uuid, open_no text, open_till date)
language plpgsql stable security definer set search_path = public as $f$
declare t uuid := public.auth_tenant_id(); v_inv boolean;
begin
  if not exists (select 1 from unnest(array['cfs.jo.view', 'cfs.pipeline.view', 'cfs.incfs.view', 'cfs.customs.view', 'cfs.docs.view', 'cfs.noc.view', 'cfs.out.view', 'cfs.reports.view', 'cfs.invoices.view', 'cfs.unbilled.view']) k where public.cfs_ok(t, k)) then
    raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  v_inv := public.cfs_ok(t, 'cfs.invoices.view');
  return query
  select c.id, x.f, greatest(x.f, s.billed), greatest(x.f, s.paid), case when v_inv then o.id end, case when v_inv then o.no end, o.till
    from public.cfs_containers c join public.cfs_job_orders j on j.id = c.job_order_id
    cross join lateral (select c.cfs_in_date + case when j.jo_type = 'Enbloc' then 0 else c.free_days end - 1 f) x
    left join lateral (select max(r.storage_to) billed, max(r.storage_to) filter (where public._cfs_inv_open(i) < 1) paid
      from public.cfs_invoice_containers r join public.cfs_invoices i on i.id = r.invoice_id where r.container_id = c.id and i.status <> 'cancelled' and i.deleted_at is null and r.storage_to is not null) s on true
    left join lateral (select i.id, coalesce(case when i.status = 'draft' then nullif(btrim(i.proforma_no), '') end, i.invoice_no) no, r.storage_to till
      from public.cfs_invoice_containers r join public.cfs_invoices i on i.id = r.invoice_id
     where r.container_id = c.id and i.status <> 'cancelled' and i.deleted_at is null and public._cfs_storage_charged(r) and public._cfs_inv_open(i) >= 1 order by r.storage_to desc limit 1) o on true
   where c.tenant_id = t and c.cfs_in_date is not null and (c.job_order_id = p_jo or (p_jo is null and not j.closed and j.cancelled_at is null));
end $f$;
revoke all on function public.cfs_storage_till(uuid) from public, anon, authenticated;
grant execute on function public.cfs_storage_till(uuid) to authenticated;

-- a further storage paper: only once the one before it is paid, and never for a day that is already on another one
create function public.cfs_storage_follows() returns trigger language plpgsql security definer set search_path = public as $f$
declare me public.cfs_invoices; o record;
begin
  if new.container_id is null or not public._cfs_storage_charged(new) then return new; end if;
  perform 1 from public.cfs_containers where id = new.container_id for update; -- two people at once: one after the other
  select * into me from public.cfs_invoices where id = new.invoice_id;
  if me.status = 'cancelled' or me.deleted_at is not null then return new; end if;
  for o in select i.status, coalesce(case when i.status = 'draft' then nullif(btrim(i.proforma_no), '') end, i.invoice_no) no, r.storage_from, r.storage_to, public._cfs_inv_open(i) >= 1 unpaid, (i.created_at, i.id) < (me.created_at, me.id) earlier
      from public.cfs_invoice_containers r join public.cfs_invoices i on i.id = r.invoice_id
     where r.container_id = new.container_id and r.invoice_id <> new.invoice_id and i.status <> 'cancelled' and i.deleted_at is null and public._cfs_storage_charged(r) loop
    if o.unpaid and o.earlier then
      raise exception 'Storage of % till % is on %, which is not paid in full yet. %', new.container_no, to_char(o.storage_to, 'DD/MM/YYYY'), o.no,
        case when o.status = 'draft' then 'Change the Storage upto date on that proforma, or record its payment first.' else 'Record its payment first.' end using errcode = 'check_violation'; end if;
    if new.storage_from <= o.storage_to and o.storage_from <= new.storage_to then
      raise exception 'Storage of % till % is already on %. Press "Draft lines from the tariff" to take only the days after it.', new.container_no, to_char(o.storage_to, 'DD/MM/YYYY'), o.no using errcode = 'check_violation'; end if;
  end loop;
  return new;
end $f$;
revoke all on function public.cfs_storage_follows() from public, anon, authenticated;
create trigger cfs_storage_follows before insert or update of container_id, storage_from, storage_to, paid_days on public.cfs_invoice_containers for each row execute function public.cfs_storage_follows();

-- a deleted draft that comes back: not when its days are on another paper by now
create function public.cfs_storage_on_restore() returns trigger language plpgsql security definer set search_path = public as $f$
declare v text;
begin
  select b.container_no || ' (' || i.invoice_no || ')' into v from public.cfs_invoice_containers a join public.cfs_invoice_containers b on b.container_id = a.container_id and b.invoice_id <> a.invoice_id
    join public.cfs_invoices i on i.id = b.invoice_id and i.status <> 'cancelled' and i.deleted_at is null
   where a.invoice_id = new.id and public._cfs_storage_charged(a) and public._cfs_storage_charged(b) and a.storage_from <= b.storage_to and b.storage_from <= a.storage_to limit 1;
  if v is not null then raise exception 'The storage days on this draft are on another invoice by now: %. It stays deleted.', v using errcode = 'check_violation'; end if;
  return new;
end $f$;
revoke all on function public.cfs_storage_on_restore() from public, anon, authenticated;
create trigger cfs_invoices_storage_restore before update of deleted_at on public.cfs_invoices for each row when (old.deleted_at is not null and new.deleted_at is null) execute function public.cfs_storage_on_restore();

insert into public._functions_before (migration, signature, body) values (3926, '(done)', '');
notify pgrst, 'reload schema';
