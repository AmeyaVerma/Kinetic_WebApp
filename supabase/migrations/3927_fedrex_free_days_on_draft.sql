-- A second run stops here and changes nothing; 3927_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3927 and signature = '(done)') then raise exception '3927 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3927 (Siddharth, 1 Jan 2027: "why does the invoice not show the free days"): a proforma kept the free days the container had at the moment of saving. Corrected on the container afterwards, the paper still printed the old number.
-- Now the draft follows the container when no money changes; when the paid days would change, or it is approved or with the approvers, it is marked "draft the lines again".
create function public._cfs_draft_free_days(p_box public.cfs_containers) returns void language plpgsql security definer set search_path = public as $f$
declare r record; v_free int; v_paid int;
begin
  if p_box.free_days is null then return; end if;
  for r in select c.id, c.invoice_id, c.gate_in, c.storage_from, c.storage_to, c.free_days, c.paid_days, i.needs_refresh,
        i.approved_at is not null or exists (select 1 from public.cfs_invoice_approvals a where a.invoice_id = i.id and a.status = 'Waiting') shut
      from public.cfs_invoice_containers c join public.cfs_invoices i on i.id = c.invoice_id where c.container_id = p_box.id and i.status = 'draft' and i.deleted_at is null
        and (c.free_days is distinct from p_box.free_days or c.gate_in is distinct from p_box.cfs_in_date) loop
    v_free := case when r.gate_in is null or r.storage_from is null or r.storage_to is null then 0 else greatest(0, r.storage_to - r.gate_in + 1 - greatest(p_box.free_days, r.storage_from - r.gate_in)) end;
    v_paid := case when r.paid_days is not null then r.paid_days when r.gate_in is null or r.storage_from is null or r.storage_to is null then 0 else greatest(0, r.storage_to - r.gate_in + 1 - greatest(coalesce(r.free_days, 0), r.storage_from - r.gate_in)) end;
    if v_free = v_paid and not r.shut then update public.cfs_invoice_containers set free_days = p_box.free_days where id = r.id and free_days is distinct from p_box.free_days; end if;
    if (v_free <> v_paid or r.shut or r.gate_in is distinct from p_box.cfs_in_date) and not r.needs_refresh then update public.cfs_invoices set needs_refresh = true where id = r.invoice_id; end if;
  end loop;
end $f$;
create function public.cfs_box_to_draft() returns trigger language plpgsql security definer set search_path = public as $f$ begin perform public._cfs_draft_free_days(new); return null; end $f$;
revoke all on function public._cfs_draft_free_days(public.cfs_containers) from public, anon, authenticated;
revoke all on function public.cfs_box_to_draft() from public, anon, authenticated;
create trigger cfs_box_to_draft after update of free_days, cfs_in_date on public.cfs_containers for each row when (old.free_days is distinct from new.free_days or old.cfs_in_date is distinct from new.cfs_in_date) execute function public.cfs_box_to_draft();
-- the drafts already there
select public._cfs_draft_free_days(c) from public.cfs_containers c where exists (select 1 from public.cfs_invoice_containers r join public.cfs_invoices i on i.id = r.invoice_id where r.container_id = c.id and i.status = 'draft' and i.deleted_at is null);

insert into public._functions_before (migration, signature, body) values (3927, '(done)', '');
notify pgrst, 'reload schema';
