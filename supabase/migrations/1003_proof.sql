-- Rolled-back proof for 1003: runs the two read-only previews. Nothing is changed.
begin;
\i 1000_kl_settings_gates_numbering.sql
\i 1002_kl_fleet_status_events.sql
\i 1003_kl_fleet_backfill_preview.sql
rollback;
