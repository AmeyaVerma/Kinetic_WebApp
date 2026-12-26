-- A second run stops here and changes nothing; 3661_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3661 and signature = '(done)') then raise exception '3661 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3661 One slot, haulage, terminal, depot or repair bill over several NVOCC bookings (D1). Switch: purchase_once.
-- The splitting of Port invoices (3543) is used as it is; a split invoice now also says what it is for:
--   kl_port_invoices.cost_type: 'port' (port additional charges, as every one so far) or a cost type of 3660 ('slot', 'terminal', 'haulage', 'depot', 'repair', 'other').
-- The profit rule reads the lines per booking (kl_port_invoice_lines) with the cost_type of their invoice. The purchase invoice filed with it has no booking, so it is never counted twice.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

alter table public.kl_port_invoices add column if not exists cost_type text not null default 'port';
alter table public.kl_port_invoices drop constraint if exists kl_port_invoices_cost_type_ok;
alter table public.kl_port_invoices add constraint kl_port_invoices_cost_type_ok check (cost_type = 'port' or public._nv_cost_type(cost_type));
comment on column public.kl_port_invoices.cost_type is 'What the split invoice is for: port, slot, terminal, haulage, depot, repair, other. The profit rule reads it (3661).';

select pg_temp.swap(3661, 'public.kl_port_invoice_save(jsonb)', $a$  perform pg_advisory_xact_lock($a$, $b$  if coalesce(nullif(p ->> 'cost_type', ''), 'port') <> 'port' and not (public.feature_on(v_ten, 'purchase_once') and public._nv_cost_type(p ->> 'cost_type')) then raise exception 'Choose what the invoice is for.'; end if;
  perform pg_advisory_xact_lock($b$);
select pg_temp.swap(3661, 'public.kl_port_invoice_save(jsonb)', $a$split_method, note, created_by_name)$a$, $b$split_method, note, created_by_name, cost_type)$b$);
select pg_temp.swap(3661, 'public.kl_port_invoice_save(jsonb)', $a$nullif(left(trim(p ->> 'note'), 500), ''), v_me)$a$, $b$nullif(left(trim(p ->> 'note'), 500), ''), v_me, coalesce(nullif(p ->> 'cost_type', ''), 'port'))$b$);
select pg_temp.swap(3661, 'public.kl_port_invoice_list(uuid,uuid)', $a$'split', i.split_method,$a$, $b$'split', i.split_method, 'cost', i.cost_type,$b$);
select pg_temp.swap(3661, 'public._kl_port_doc(uuid,text,text)', $a$set kind = 'other',$a$, $b$set kind = case when public._nv_cost_type(i.cost_type) then i.cost_type else 'other' end,$b$);
select pg_temp.swap(3661, 'public._kl_port_doc(uuid,text,text)', $a$format('PORT CHARGES: our share$a$, $b$format(case i.cost_type when 'port' then 'PORT CHARGES' when 'other' then 'SPLIT INVOICE' else upper(public._nv_cost_word(i.cost_type)) end || ': our share$b$);

-- the containers of one booking, so that a bill without container numbers can be split by booking
create or replace function public.kl_booking_boxes(p_ref text) returns table (container_no text, size text) language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public._kl_port_may(true); v_id uuid;
begin
  select b.id into v_id from public.bookings b where b.tenant_id = v_ten and b.module = 'nvocc' and upper(btrim(b.booking_ref)) = upper(btrim(p_ref)) and not coalesce(b.cancelled, false) and not coalesce(b.voided, false);
  if v_id is null then raise exception 'No open NVOCC booking has the number %.', p_ref using errcode = 'no_data_found'; end if;
  return query
    select public._purchase_tight(c.container_no), max(coalesce(bc.size_group, b.container_type)) from public.booking_containers bc join public.containers c on c.id = bc.container_id join public.bookings b on b.id = bc.booking_id
     where bc.booking_id = v_id and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated', 'removed_from_booking') and public._purchase_tight(c.container_no) is not null group by 1 order by 1;
end $$;
revoke all on function public.kl_booking_boxes(text) from public, anon;
grant execute on function public.kl_booking_boxes(text) to authenticated;

insert into public._functions_before (migration, signature, body) values (3661, '(done)', 'select 1');
notify pgrst, 'reload schema';
