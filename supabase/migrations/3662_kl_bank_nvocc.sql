-- A second run stops here and changes nothing; 3662_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3662 and signature = '(done)') then raise exception '3662 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3662 Bank matching on NVOCC bookings, the saving part (D2). Switch: bank_nvocc. RKS and Fedrex answers do not change.
-- A match kept only a freight booking (bank_txn_links.booking_id). It now also has nv_booking_id: the NVOCC booking of the invoice, of the vendor invoice, or the one chosen by hand.
-- It is filled by one trigger, so every way in (Paid, Match, Several, Link payment) keeps it. It takes effect when Kinetic's bank feed is on; without bank lines nothing shows.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

alter table public.bank_txn_links add column if not exists nv_booking_id uuid references public.bookings(id) on delete set null;
create index if not exists bank_txn_links_nv_booking on public.bank_txn_links (nv_booking_id) where nv_booking_id is not null;
comment on column public.bank_txn_links.nv_booking_id is 'The NVOCC booking of the match (3662); booking_id is a freight booking.';
alter table public.bank_txn_links drop constraint bank_txn_links_check2;
alter table public.bank_txn_links add constraint bank_txn_links_check2 check (kind <> 'booking' or booking_id is not null or nv_booking_id is not null);

create or replace function public._bank_link_nv() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.nv_booking_id is null and new.booking_id is null and (new.invoice_id is not null or new.purchase_doc_id is not null) and public._kl_feature(new.tenant_id, 'bank_nvocc') then
    new.nv_booking_id := coalesce((select i.booking_id from public.invoices i where i.id = new.invoice_id and i.ff_shipment_id is null), (select d.booking_id from public.sales_purchase_docs d where d.id = new.purchase_doc_id));
  end if;
  return new;
end $$;
revoke all on function public._bank_link_nv() from public, anon, authenticated;
drop trigger if exists bank_txn_links_nv on public.bank_txn_links;
create trigger bank_txn_links_nv before insert on public.bank_txn_links for each row execute function public._bank_link_nv();

select pg_temp.swap(3662, 'public.bank_link_booking(text,uuid,numeric,text,text,text)', $a$v_id uuid; v_kind text;$a$, $b$v_id uuid; v_kind text; v_nv boolean; v_nv_id uuid;$b$);
select pg_temp.swap(3662, 'public.bank_link_booking(text,uuid,numeric,text,text,text)', $a$  t := public._bank_take(p_txn, p_amount);$a$, $b$  t := public._bank_take(p_txn, p_amount);
  v_nv := public._kl_feature(t.tenant_id, 'bank_nvocc'); -- 3662$b$);
select pg_temp.swap(3662, 'public.bank_link_booking(text,uuid,numeric,text,text,text)', $a$      select v.ff_shipment_id, round($a$, $b$      select coalesce(v.ff_shipment_id, case when v_nv then v.booking_id end), round($b$);
select pg_temp.swap(3662, 'public.bank_link_booking(text,uuid,numeric,text,text,text)', $a$      select z.ff_shipment_id, round($a$, $b$      select coalesce(z.ff_shipment_id, case when v_nv then (select d.booking_id from public.sales_purchase_docs d where d.tenant_id = z.tenant_id and d.zoho_bill_id = z.zoho_id and d.removed_at is null and d.booking_id is not null limit 1) end), round($b$);
select pg_temp.swap(3662, 'public.bank_link_booking(text,uuid,numeric,text,text,text)', $a$  if v_booking is not null and not exists (select 1 from public.ff_shipments$a$, $b$  if v_nv and exists (select 1 from public.bookings b where b.id = v_booking and b.tenant_id = t.tenant_id and b.module = 'nvocc') then v_nv_id := v_booking; v_booking := null; end if;
  if v_booking is not null and not exists (select 1 from public.ff_shipments$b$);
select pg_temp.swap(3662, 'public.bank_link_booking(text,uuid,numeric,text,text,text)', $a$doc_no, party, note, created_by_name)
$a$, $b$doc_no, party, note, created_by_name, nv_booking_id)
$b$);
select pg_temp.swap(3662, 'public.bank_link_booking(text,uuid,numeric,text,text,text)', $a$coalesce(v_me, 'Finance'))
$a$, $b$coalesce(v_me, 'Finance'), v_nv_id)
$b$);
-- a vendor invoice on an NVOCC booking is paid like one on a freight job
select pg_temp.swap(3662, 'public.purchase_doc_pay(uuid,text,numeric)', $a$  if d.ff_shipment_id is not null or d.zoho_bill_id is not null then
    j := public.bank_link_booking(p_txn, d.ff_shipment_id,$a$, $b$  if d.ff_shipment_id is not null or d.zoho_bill_id is not null or (d.booking_id is not null and public._kl_feature(d.tenant_id, 'bank_nvocc')) then
    j := public.bank_link_booking(p_txn, coalesce(d.ff_shipment_id, case when public._kl_feature(d.tenant_id, 'bank_nvocc') then d.booking_id end),$b$);

insert into public._functions_before (migration, signature, body) values (3662, '(done)', 'select 1');
notify pgrst, 'reload schema';
