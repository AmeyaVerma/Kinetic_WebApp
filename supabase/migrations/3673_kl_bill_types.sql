-- A second run stops here and changes nothing; 3673_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3673 and signature = '(done)') then raise exception '3673 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3673 Two more sales invoice types on a Kinetic NVOCC booking: Detention and Repair recovery (D11). Switch: nv_bill_types. They are neither the freight nor the local invoice of the booking, so the
-- release card still asks for those. And two freight invoices on one NVOCC booking when they are billed to two different customers (the shipper and the consignee each pay a part); never two to the
-- same one. RKS and Kinetic freight keep one freight invoice for each booking and their list of types.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

alter table public.invoices drop constraint if exists invoices_bill_type_check;
alter table public.invoices add constraint invoices_bill_type_check check (bill_type = any (array['freight', 'local', 'additional_local', 'detention', 'repair']));

select pg_temp.swap(3673, 'public.save_invoice(jsonb)', $a$when p ->> 'bill_type' in ('freight', 'local', 'additional_local') then p ->> 'bill_type' else bill_type end,$a$,
  $b$when p ->> 'bill_type' in ('freight', 'local', 'additional_local') then p ->> 'bill_type'
      when p ->> 'bill_type' in ('detention', 'repair') and v_ff is null and v_booking is not null and public._kl_feature(tenant_id, 'nv_bill_types') then p ->> 'bill_type' else bill_type end, -- 3673$b$);
-- what the type says goes before what the lines say
select pg_temp.swap(3673, 'public._kl_invoice_kinds(uuid)', $a$     where k is not null and not$a$, $b$     where k is not null and (k in ('detention', 'repair') or public._invoice_bill_type(p_inv) not in ('detention', 'repair')) and not$b$);
-- on the Lifecycle they stand as "other" sales invoices, with their name
select pg_temp.swap(3673, 'public._bk_invoice_rows_sync(uuid)', $a$v_kind := public._invoice_bill_type(r.id);$a$, $b$v_kind := public._invoice_bill_type(r.id); if v_kind in ('detention', 'repair') then v_kind := 'other'; end if; -- 3673$b$);
select pg_temp.swap(3673, 'public.kl_invoice_steps_list(uuid)', $a$(select 'Additional local invoice' from public.invoices i where i.id = e.invoice_id and i.bill_type = 'additional_local')$a$,
  $b$(select case i.bill_type when 'additional_local' then 'Additional local invoice' when 'detention' then 'Detention invoice' when 'repair' then 'Repair recovery invoice' end from public.invoices i where i.id = e.invoice_id)$b$);

create or replace function public._same_customer(a public.invoices, b public.invoices) returns boolean language sql immutable set search_path to 'public' as $$
  select case when a.party_id is not null and b.party_id is not null then a.party_id = b.party_id else public._bank_norm(a.party_name) = public._bank_norm(b.party_name) end $$;
revoke all on function public._same_customer(public.invoices, public.invoices) from public, anon, authenticated;
select pg_temp.swaps(3673, 'public.tg_invoice_one_freight()',
  $a$declare v_ref text;$a$, $b$declare v_ref text; v_two boolean := new.ff_shipment_id is null and new.booking_id is not null and public._kl_feature(new.tenant_id, 'nv_bill_types'); -- 3673: one for each customer$b$,
  $a$and public._invoice_live_sale(old) then return new; end if;$a$, $b$and public._invoice_live_sale(old) and (not v_two or public._same_customer(old, new)) then return new; end if;$b$,
  $a$and public._invoice_bill_type(i.id) = 'freight' limit 1;
$a$, $b$and public._invoice_bill_type(i.id) = 'freight' and (not v_two or public._same_customer(i, new)) limit 1;
  if v_ref is not null and v_two then raise exception 'This booking already has a freight invoice to this customer (%). A second one can only go to another customer.', v_ref using errcode = 'restrict_violation'; end if;
$b$);
drop trigger if exists ab_invoice_one_freight on public.invoices;
create trigger ab_invoice_one_freight before update of bill_type, ff_shipment_id, booking_id, deleted_at, cancelled_at, status, party_id, party_name on public.invoices for each row execute function public.tg_invoice_one_freight();

insert into public._functions_before (migration, signature, body) values (3673, '(done)', 'select 1');
notify pgrst, 'reload schema';
