-- 1276: A booking's customer is its Booking party, everywhere.
--
-- Why: the DSR, the Arrival sheet and the customer page find a customer's bookings by the booking party and its name,
-- but the older link customer_id (still read by the RKS customer portal) was only set when the booking was made.
-- Changing the Booking party on a booking later moved the name and booking_party_id but left customer_id on the old
-- customer. Live on 17 Dec: RKSF2627000036 is Trident's booking but customer_id still pointed at NITCO LTD, so a Nitco
-- portal login could see it; KLF2627000001 (NITCO LTD) pointed at a test party.
--
-- What this does:
--   1. Every insert or change of a booking keeps customer_id equal to booking_party_id, and fills a blank customer
--      name from the booking party, whichever screen or function saves it.
--   2. Puts the two rows that are out of step back in line (old values are in 1276_undo.sql).
-- Nothing else on a booking changes. The sheets keep their rules (on hold off the Arrival sheet, Booking No. as today).

create or replace function public.ff_customer_follows_party()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare v_name text;
begin
  if new.booking_party_id is null then return new; end if;
  if new.customer_id is distinct from new.booking_party_id::text then
    new.customer_id := new.booking_party_id::text;
  end if;
  if nullif(trim(coalesce(new.customer_name, '')), '') is null then
    select coalesce(nullif(trim(p.display_name), ''), p.legal_name) into v_name from public.parties p where p.id = new.booking_party_id;
    new.customer_name := v_name;
  end if;
  return new;
end $function$;

-- zz_ so it runs after the edit guards (they judge what the person sent, not this follow-on change).
drop trigger if exists zz_ff_customer_follows_party on public.ff_shipments;
create trigger zz_ff_customer_follows_party
  before insert or update of booking_party_id, customer_id, customer_name on public.ff_shipments
  for each row execute function public.ff_customer_follows_party();

-- Rows already out of step (2 on live on 17 Dec: RKSF2627000036, KLF2627000001).
do $$
begin
  perform set_config('app.key_change', '1', true);
  update public.ff_shipments set customer_id = booking_party_id::text
   where booking_party_id is not null and customer_id is distinct from booking_party_id::text;
  perform set_config('app.key_change', '', true);
end $$;
