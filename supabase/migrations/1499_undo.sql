-- Undo 1499: removes bl_use_value. Values already taken from a BL stay on the bookings; bl_sync_log rows with source 'use_bl' hold each
-- value before and after, to put back by hand if needed.
drop function if exists public.bl_use_value(uuid, text, text, text, uuid);
