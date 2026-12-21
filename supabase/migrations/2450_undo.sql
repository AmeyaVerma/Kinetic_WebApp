-- Undo 2450: removes the lane BL numbering. Run only while no BL has been made with a lane number
-- (the bls rows keep their numbers either way; this only stops new ones).
drop function if exists public.set_kl_bl_numbering(int, boolean);
drop function if exists public.kl_bl_number_settings();
drop function if exists public.next_kl_bl_number(text, text);
drop function if exists public.kl_bl_number_taken(uuid, text);
drop function if exists public.kl_bl_counter_key(text, boolean);
delete from public.document_sequences where fy_code = 'ALL' and (series = 'kl_bl' or series like 'kl_bl:%');
alter table public.company_settings drop column if exists bl_lane_per_lane;
alter table public.company_settings drop column if exists bl_lane_start;
