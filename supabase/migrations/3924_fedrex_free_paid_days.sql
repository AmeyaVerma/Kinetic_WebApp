-- A second run stops here and changes nothing; 3924_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3924 and signature = '(done)') then raise exception '3924 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3924 (Siddharth, 31 Dec 2026): 1) the invoice prints free days and paid days per container, so both are saved with it and an issued paper never changes; 2) "there are 0 free days for Enblock shipments":
-- whatever the customer's tariff or the storage table says, and also when the type of a job order is changed later.
alter table public.cfs_invoice_containers add column free_days int check (free_days >= 0), add column paid_days int check (paid_days >= 0);

do $$ declare r record; d text;
begin
  for r in select * from (values
    ('public.cfs_save_invoice(jsonb,jsonb,jsonb)', 'gate_in, storage_from, storage_to, total_days, storage_charges)', 'gate_in, storage_from, storage_to, total_days, free_days, paid_days, storage_charges)'),
    ('public.cfs_save_invoice(jsonb,jsonb,jsonb)', 'nullif(l->>''total_days'', '''')::int, coalesce(', 'nullif(l->>''total_days'', '''')::int,
      coalesce(nullif(l->>''free_days'', '''')::int, (select c.free_days from public.cfs_containers c where c.id = nullif(l->>''container_id'', '''')::uuid and c.tenant_id = t)), nullif(l->>''paid_days'', '''')::int, coalesce('),
    ('public._cfs_free_days(uuid,date,text,text)', 'select * into j from public.cfs_job_orders where id = p_jo;', 'select * into j from public.cfs_job_orders where id = p_jo;
  if j.jo_type = ''Enbloc'' then return 0; end if; -- 3924: En-Block has no free days'),
    ('public.cfs_container_before()', 'if new.rms then new.customs_status', '-- 3924: En-Block has none, also when a number is typed
  if new.cfs_in_date is not null and new.cfs_out_date is null and new.free_days is distinct from 0 and exists (select 1 from public.cfs_job_orders j where j.id = new.job_order_id and j.jo_type = ''Enbloc'') then new.free_days := 0; end if;
  if new.rms then new.customs_status')) v(sig, was, now_is)
  loop
    d := pg_get_functiondef(r.sig::regprocedure);
    if (length(d) - length(replace(d, r.was, ''))) / length(r.was) <> 1 then raise exception '3924: % is not as expected. Nothing was changed.', r.sig; end if;
    insert into public._functions_before (migration, signature, body) values (3924, r.sig, d) on conflict (migration, signature) do nothing; -- the first body kept is the one from before
    execute replace(d, r.was, r.now_is);
  end loop;
end $$;

/* the type of a job order is changed (by approval): its boxes still in the CFS get the free days of the new type, and a draft proforma asks to be worked out again */
create function public.cfs_jo_type_free_days() returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin
  update public.cfs_containers set free_days = null where job_order_id = new.id and cfs_in_date is not null and cfs_out_date is null; -- cfs_container_before fills a blank one
  update public.cfs_invoices set needs_refresh = true where job_order_id = new.id and status = 'draft' and deleted_at is null and not needs_refresh;
  return null;
end $f$;
revoke all on function public.cfs_jo_type_free_days() from public, anon, authenticated;
create trigger cfs_jo_type_free_days after update of jo_type on public.cfs_job_orders for each row when ((new.jo_type = 'Enbloc') is distinct from (old.jo_type = 'Enbloc')) execute function public.cfs_jo_type_free_days();

-- drafts made before this: the free days their containers have now (paid days are worked out from the saved dates)
update public.cfs_invoice_containers r set free_days = c.free_days from public.cfs_containers c, public.cfs_invoices i
 where c.id = r.container_id and i.id = r.invoice_id and i.status = 'draft' and i.deleted_at is null and r.free_days is null and c.free_days is not null
   and not exists (select 1 from public.cfs_job_orders o where o.id = i.job_order_id and o.closed);
insert into public._functions_before (migration, signature, body) values (3924, '(done)', '');
notify pgrst, 'reload schema';
