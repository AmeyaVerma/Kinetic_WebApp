-- A second run stops here and changes nothing; 3904_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3904 and signature = '(done)') then raise exception '3904 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3904 (Siddharth, 27 Dec: "why is there a need to upload the statement? we will have zoho live banking connected"): the bank lines of Fedrex Terminals come from Zoho by themselves.
--  1. The bank feed that runs for RKS (SQL 1890, function zoho-bank-feed) may also run for Fedrex. It does nothing for Fedrex until Zoho is connected in the Fedrex settings. The code of the feed is not changed.
--  2. After each good read of the FEDREX feed its lines are copied to cfs_bank_txns, where payments are matched. The trigger is on the list of runs and returns at once for any other company.
--     Zoho gives a line a new number when it is categorised there (3301): the line here, with its payment, follows to the new number. A line that is gone in Zoho goes here too, unless a payment stands on it.
--  3. cfs_bank_feed_info: connected or not, last read, last error, for whoever may see the Fedrex bank page.

create or replace function public._cfs_bank_from_zoho(p_tenant uuid) returns integer language plpgsql security definer set search_path to 'public' as $$
declare o record; v_to text; n int; norm text := '[^A-Za-z0-9]+';
begin
  if not public.is_fedrex_tenant(p_tenant) then return 0; end if;
  perform pg_advisory_xact_lock(hashtext('cfs_bank_zoho:' || p_tenant::text));
  for o in select b.id, z.* from public.cfs_bank_txns b join public.zoho_bank_txns z on z.tenant_id = b.tenant_id and b.import_key = 'zoho:' || z.txn_id where b.tenant_id = p_tenant and z.removed_at is not null order by z.txn_id loop
    v_to := null;
    select x.txn_id into v_to from public.zoho_bank_txns x
     where x.tenant_id = p_tenant and x.removed_at is null and x.account_id = o.account_id and x.date = o.date and x.amount = o.amount and x.direction = o.direction and x.currency = o.currency
       and x.changed_at >= o.removed_at - interval '1 day'
       and case when regexp_replace(x.reference, norm, '', 'g') <> '' and regexp_replace(o.reference, norm, '', 'g') <> '' then upper(regexp_replace(x.reference, norm, '', 'g')) = upper(regexp_replace(o.reference, norm, '', 'g'))
                else upper(regexp_replace(x.description, norm, '', 'g')) = upper(regexp_replace(o.description, norm, '', 'g')) end
       and not exists (select 1 from public.cfs_bank_txns c where c.tenant_id = p_tenant and c.import_key = 'zoho:' || x.txn_id
             and (exists (select 1 from public.cfs_receipts r where r.bank_txn_id = c.id) or exists (select 1 from public.cfs_bill_payments r where r.bank_txn_id = c.id)))
     order by x.txn_id limit 1;
    if v_to is not null then -- the new number may have come one read earlier: that copy, on which nothing stands, makes room
      delete from public.cfs_bank_txns where tenant_id = p_tenant and import_key = 'zoho:' || v_to;
      update public.cfs_bank_txns set import_key = 'zoho:' || v_to where id = o.id;
    end if;
  end loop;
  delete from public.cfs_bank_txns b using public.zoho_bank_txns z
   where b.tenant_id = p_tenant and z.tenant_id = p_tenant and b.import_key = 'zoho:' || z.txn_id and z.removed_at is not null
     and not exists (select 1 from public.cfs_receipts r where r.bank_txn_id = b.id) and not exists (select 1 from public.cfs_bill_payments r where r.bank_txn_id = b.id);
  insert into public.cfs_bank_txns as b (tenant_id, txn_date, narration, ref, debit, credit, import_key, source)
  select p_tenant, z.date, nullif(btrim(concat_ws(' · ', nullif(z.payee, ''), nullif(z.description, ''))), ''), nullif(z.reference, ''),
         case when z.direction = 'out' then z.amount else 0 end, case when z.direction = 'in' then z.amount else 0 end, 'zoho:' || z.txn_id, 'Zoho'
    from public.zoho_bank_txns z where z.tenant_id = p_tenant and z.removed_at is null and z.currency = 'INR' and z.amount > 0
  on conflict (tenant_id, import_key) where import_key is not null do update set txn_date = excluded.txn_date, narration = excluded.narration, ref = excluded.ref, debit = excluded.debit, credit = excluded.credit
   where (b.txn_date, b.narration, b.ref, b.debit, b.credit) is distinct from (excluded.txn_date, excluded.narration, excluded.ref, excluded.debit, excluded.credit);
  get diagnostics n = row_count; return n;
end $$;

create or replace function public.cfs_bank_zoho_run() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if public.is_fedrex_tenant(new.tenant_id) then
    -- a fault here must never stop the bank read itself; the next read copies again
    begin perform public._cfs_bank_from_zoho(new.tenant_id); exception when others then raise warning 'Fedrex bank lines not copied: %', sqlerrm; end;
  end if;
  return null;
end $$;
drop trigger if exists cfs_bank_zoho_run on public.zoho_bank_feed_runs;
create trigger cfs_bank_zoho_run after update of finished_at on public.zoho_bank_feed_runs for each row when (old.finished_at is null and new.finished_at is not null and new.error is null) execute function public.cfs_bank_zoho_run();

create or replace function public.cfs_bank_feed_info() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id();
begin
  if not public.cfs_ok(t, 'cfs.bank.view') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object('connected', exists (select 1 from public.zoho_connections where tenant_id = t and connected),
    'last_ok_at', (select last_ok_at from public.zoho_bank_feed_state where tenant_id = t), 'error', (select last_error from public.zoho_bank_feed_state where tenant_id = t and fail_count > 0));
end $$;

update public.zoho_bank_feed_config c set value = concat_ws(',', nullif(btrim(c.value), ''), f.id::text)
  from (select id from public.tenants where public.is_fedrex_tenant(id) limit 1) f where c.key = 'tenants' and position(f.id::text in c.value) = 0;

do $r$ declare f text; begin
  foreach f in array array['_cfs_bank_from_zoho(uuid)', 'cfs_bank_zoho_run()'] loop execute format('revoke all on function public.%s from public, anon, authenticated', f); end loop;
end $r$;
revoke all on function public.cfs_bank_feed_info() from public, anon; grant execute on function public.cfs_bank_feed_info() to authenticated;
insert into public._functions_before (migration, signature, body) values (3904, '(done)', 'select 1');
notify pgrst, 'reload schema';
