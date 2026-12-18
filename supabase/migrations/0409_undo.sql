-- Undo 0409. Drops the charge master (tariffs and invoices are untouched; tariff add-ons added from it stay as ordinary add-ons).
drop table if exists public.cfs_charges;
