-- Undo 1500. Papers uploaded from the KYC card stay in party_documents (doc_kind 'kyc:...') and in the Documents list.
drop function if exists public.party_kyc_set(uuid, text, boolean);
drop function if exists public.party_kyc(uuid);
drop function if exists public.party_kyc_many(uuid[]);
drop function if exists public.party_kyc_row(uuid);
drop function if exists public.kyc_required(text, text[], boolean);
alter table public.parties drop column if exists kyc_not_msme_at;
alter table public.parties drop column if exists kyc_not_msme_by;
alter table public.parties drop column if exists kyc_not_msme;
