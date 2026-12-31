-- A second run stops here and changes nothing; 3925_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3925 and signature = '(done)') then raise exception '3925 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3925 (Siddharth, 31 Dec 2026): "no invoices can be made, no proforma or tax without uploading the BL, especially for Enblock shipments". The file itself must be on the job order; the tick "BL received" is not enough.
create function public._cfs_has_bl(p_jo uuid) returns boolean language sql stable security definer set search_path = public as $f$
  select exists (select 1 from public.cfs_jo_files f where f.job_order_id = p_jo and btrim(f.kind) ~* '^[hm]?bl( copy)?$') $f$;
revoke all on function public._cfs_has_bl(uuid) from public, anon, authenticated;

create function public.cfs_invoice_needs_bl() returns trigger language plpgsql security definer set search_path = public as $f$
begin
  if new.deleted_at is not null then return new; end if;
  -- payments, marks and a cancellation on what is already there go on as before
  if tg_op = 'UPDATE' and not (
       (old.status = 'draft' and new.status = 'issued') or old.deleted_at is not null
       or (new.approved_at is not null and new.approved_at is distinct from old.approved_at)
       or (new.status = 'draft' and (new.job_order_id, new.lot_id, new.invoice_date, new.delivery_date, new.subtotal, new.total) is distinct from (old.job_order_id, old.lot_id, old.invoice_date, old.delivery_date, old.subtotal, old.total))) then return new; end if;
  if new.job_order_id is null then raise exception 'Choose the job order first. No proforma or tax invoice is made without a job order and its BL.' using errcode = 'check_violation'; end if;
  if not public._cfs_has_bl(new.job_order_id) then
    raise exception 'Upload the BL on job order % first. No proforma or tax invoice is made without it.', coalesce((select jo_no from public.cfs_job_orders where id = new.job_order_id), '') using errcode = 'check_violation';
  end if;
  return new;
end $f$;
revoke all on function public.cfs_invoice_needs_bl() from public, anon, authenticated;
create trigger cfs_invoices_needs_bl before insert or update on public.cfs_invoices for each row execute function public.cfs_invoice_needs_bl();

-- the last BL stays while there is a proforma or tax invoice on the job order
create function public.cfs_jo_file_keep_bl() returns trigger language plpgsql security definer set search_path = public as $f$
begin
  if exists (select 1 from public.cfs_invoices i where i.job_order_id = old.job_order_id and i.deleted_at is null and i.status <> 'cancelled') and not public._cfs_has_bl(old.job_order_id) then
    raise exception 'The BL stays while the job order has a proforma or tax invoice. Upload the right BL first, then remove this one.' using errcode = 'check_violation';
  end if;
  return null;
end $f$;
revoke all on function public.cfs_jo_file_keep_bl() from public, anon, authenticated;
create trigger cfs_jo_files_keep_bl after delete or update of kind, job_order_id on public.cfs_jo_files for each row when (btrim(old.kind) ~* '^[hm]?bl( copy)?$') execute function public.cfs_jo_file_keep_bl();

insert into public._functions_before (migration, signature, body) values (3925, '(done)', '');
notify pgrst, 'reload schema';
