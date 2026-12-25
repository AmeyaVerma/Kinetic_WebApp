-- Undo 2510: removes the slot buy lines 2510 wrote, then its functions and tables. Other buy and sell lines are untouched.
begin;
delete from public.booking_charges c using public.kl_booking_slot_costs s where c.id = s.charge_id;
drop function if exists public.kl_set_booking_slot_costs(uuid, jsonb);
drop function if exists public.kl_slot_rate_match(uuid, text);
drop table if exists public.kl_booking_slot_costs;
drop table if exists public.kl_slot_rates;
commit;
