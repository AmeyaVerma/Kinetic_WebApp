-- Undo 1950: drops the eight strategy fields, the lane capacity table and the idle alert setting. Every value typed in them is lost.
begin;
drop trigger if exists a01_enquiries_lost_to_tidy on public.enquiries;
drop function if exists public.enquiries_lost_to_tidy();
alter table public.enquiries drop constraint if exists enquiries_source_known;
alter table public.enquiries drop constraint if exists enquiries_quote_version_positive;
alter table public.enquiries drop column if exists source, drop column if exists received_at, drop column if exists lost_to, drop column if exists quote_version;
alter table public.bookings drop constraint if exists bookings_business_type_known;
alter table public.bookings drop constraint if exists bookings_confirmed_after_request;
drop index if exists public.bookings_nominated_by_agent_idx;
alter table public.bookings drop column if exists business_type, drop column if exists nominated_by_agent_id,
  drop column if exists request_sent_at, drop column if exists confirmed_at, drop column if exists booking_copy_sent_at;
drop table if exists public.party_lane_capacity;
delete from public.kl_settings where key = 'strategy_idle_alert' and updated_by = 'SQL 1950';
commit;
