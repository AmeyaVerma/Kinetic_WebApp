-- Undo 3090: no rate notes. The return dates stay on the containers.
create or replace function public._line_charge_notes(p_tenant uuid, p_vendor text, p_charges jsonb, p_ff uuid, p_booking uuid, p_doc uuid, p_before timestamptz, p_show boolean) returns text[] language sql stable security definer set search_path to 'public' as $$ select '{}'::text[] $$;
