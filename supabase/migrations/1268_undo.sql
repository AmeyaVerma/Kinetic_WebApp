-- 1268 undo: removes the ledger read, the guard trigger and the five party fields. Values typed into them are lost.
drop function if exists public.party_ledger(uuid);
drop trigger if exists parties_finance_guard on public.parties;
drop function if exists public.parties_finance_guard();
drop function if exists public.party_gst_treatment_guess(text, text, text);
alter table public.parties drop constraint if exists parties_customer_type_check;
alter table public.parties drop constraint if exists parties_gst_treatment_check;
alter table public.parties drop constraint if exists parties_tds_section_check;
alter table public.parties drop column if exists opening_balance_date;
alter table public.parties drop column if exists opening_balance;
alter table public.parties drop column if exists tds_section;
alter table public.parties drop column if exists gst_treatment;
alter table public.parties drop column if exists customer_type;
