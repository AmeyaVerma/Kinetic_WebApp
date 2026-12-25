-- Undo 2511 (gate EIRs). Files in container-files under <company>/gate-eir/ are left; delete them by hand if wanted.
drop function if exists public.kl_mnr_eirs(uuid);
drop function if exists public.kl_mnr_open_from_eir(uuid, text, text, text, text);
drop function if exists public.kl_gate_eir_cancel(uuid, text);
drop function if exists public.kl_gate_eir_save(uuid, uuid, text, timestamptz, uuid, uuid, text, text, text, text, jsonb, jsonb);
drop function if exists public.kl_gate_eir_files_ok(jsonb, text);
drop table if exists public.kl_gate_eirs;
drop function if exists public.kl_gate_eir_reader();
drop function if exists public.kl_gate_eir_writer();
