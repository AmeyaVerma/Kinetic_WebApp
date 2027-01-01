-- Undo of 4082. The payable to line of each rate goes back to what it was (a rate saved since keeps buy + rebate). Ancillary profit, the NVOCC incentive and rebate, and Incentive paid marks are kept in _data_after_4082_*.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4082) then raise exception '4082 has not been run. Nothing was changed.'; end if;
  drop trigger aa_agent_rates_rules on public.ff_agent_rates; drop trigger aa_slot_line_locked on public.booking_charges;
  for r in select * from public._functions_before where migration = 4082 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
update public.ff_agent_rates r set line_paid_rate = b.line_paid_rate from public._data_before_4082 b where b.id = r.id and r.updated_at = b.updated_at and r.line_paid_rate is distinct from b.line_paid_rate;
create table public._data_after_4082_rates as select id, ff_shipment_id, container_type, buy_by, buy_at from public.ff_agent_rates;
create table public._data_after_4082_parts as select * from public.booking_rate_parts;
create table public._data_after_4082_paid as select * from public.incentive_payments;
alter table public._data_after_4082_rates enable row level security; alter table public._data_after_4082_parts enable row level security; alter table public._data_after_4082_paid enable row level security;
revoke all on public._data_after_4082_rates, public._data_after_4082_parts, public._data_after_4082_paid from public, anon, authenticated;
drop function public.line_over_payable(uuid, uuid), public._line_over(uuid, uuid, uuid), public.incentive_mark_undo(uuid), public.incentive_mark_paid(uuid, uuid, date, text), public._incentive_due(uuid, uuid), public.booking_rate_parts_save(uuid, uuid, jsonb), public._nv_box_types(uuid), public.tg_agent_rates_rules(), public.tg_slot_line_locked();
drop table public.incentive_payments, public.booking_rate_parts, public._data_before_4082;
alter table public.ff_agent_rates drop column buy_by, drop column buy_by_name, drop column buy_at;
delete from public._functions_before where migration = 4082;
notify pgrst, 'reload schema';
