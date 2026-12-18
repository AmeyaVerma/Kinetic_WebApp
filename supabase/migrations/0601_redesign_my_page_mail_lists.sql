-- 0601 (T1, RKS redesign, screen 29 My page): named mail lists per person ("send notices to named lists").
-- Kept on the person's own rks_personal row (0506), so the existing policy rks_personal_rw already applies:
-- only that person and an Admin of the same company can read or change it. Shape: [{ "name": "CHA team", "emails": ["a@x.com", ...] }].
-- Until this is applied, the app keeps the lists in the browser only (localStorage) and says so on the page.
alter table public.rks_personal add column if not exists mail_lists jsonb not null default '[]'::jsonb;
alter table public.rks_personal drop constraint if exists rks_personal_mail_lists_is_array;
alter table public.rks_personal add constraint rks_personal_mail_lists_is_array check (jsonb_typeof(mail_lists) = 'array');
