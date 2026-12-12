-- 0870 (Siddharth 140): a phone number on each person's Profile in Settings.
-- File only: NOT applied. Run by Ameya when he chooses.
-- The existing "Users can update own profile" policy lets a person change their own row, and guard_profile_self_update
-- (0137) only blocks role, company, status and active company, so a person can set their own phone with no new policy.
-- Until this runs, the Profile tab shows the phone box and says it cannot be saved yet.
alter table public.profiles add column if not exists phone text;
alter table public.profiles drop constraint if exists profiles_phone_check;
alter table public.profiles add constraint profiles_phone_check
  check (phone is null or (length(phone) between 6 and 20 and phone ~ '^\+?[0-9 ()-]+$'));
comment on column public.profiles.phone is 'Work phone the person enters on Settings > Profile (Siddharth 140).';
