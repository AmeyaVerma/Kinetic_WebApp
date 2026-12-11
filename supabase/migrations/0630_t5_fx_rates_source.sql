-- 0630_t5_fx_rates_source
-- Redesign screen 18 (Exchange rates): each rate records where it came from (RBI reference rate, Bank rate, Other).
-- Purely additive; existing rows read as 'RBI reference rate'. Rollback: drop the column.
alter table public.fx_rates add column if not exists source text not null default 'RBI reference rate';
