-- Undo of 4073: no security deposits in RKS and Kinetic, and the DO no longer waits for one. Put the website back first.
-- What was recorded is kept in _data_before_4073_deposits and _data_before_4073_moves; payments that came out of a deposit stay on their invoices; the bank lines of deposits are free again.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4073) then raise exception '4073 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4073 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger zz_deposit_receipt on public.invoice_receipts;
drop trigger a_deposit_link on public.bank_txn_links;
drop function public.guard_deposit_link(), public.guard_deposit_receipt();
drop function public.security_deposit_add(uuid, uuid, uuid, date, numeric, text, text, text, text, text, text), public.security_deposit_invoices(uuid), public.security_deposit_apply(uuid, uuid, numeric), public.security_deposit_return(uuid, date, numeric, text, text, text, text, text, text),
  public.security_deposit_void(uuid, uuid, text), public.security_deposits_list(uuid, uuid, uuid), public.security_deposit_bookings(text, uuid);
create table public._data_before_4073_deposits as select d.*, to_jsonb(k) as bank_link from public.security_deposits d left join public.bank_txn_links k on k.id = d.link_id;
create table public._data_before_4073_moves as select m.*, to_jsonb(k) as bank_link from public.security_deposit_moves m left join public.bank_txn_links k on k.id = m.link_id;
create table public._data_before_4073_fedrex as select id, job_order_id from public.cfs_advances where job_order_id is not null;
alter table public._data_before_4073_deposits enable row level security; alter table public._data_before_4073_moves enable row level security; alter table public._data_before_4073_fedrex enable row level security;
revoke all on public._data_before_4073_deposits, public._data_before_4073_moves, public._data_before_4073_fedrex from public, anon, authenticated;
drop table public.security_deposit_moves, public.security_deposits;
drop function public._deposit_left(uuid), public._deposit_may(text), public._deposit_ok(uuid, uuid), public._deposit_empty_on(uuid, uuid), public._deposit_link(text, numeric, text, text, text, text, text);
delete from public.bank_txn_links where kind in ('deposit', 'deposit_back');
alter table public.bank_txn_links drop constraint bank_txn_links_deposit_check, drop constraint bank_txn_links_kind_check, add constraint bank_txn_links_kind_check check (kind = any (array['receipt', 'booking', 'bill', 'salary', 'purchase', 'refund']));
alter table public.cfs_advances drop column job_order_id;
delete from public._functions_before where migration = 4073;
notify pgrst, 'reload schema';
