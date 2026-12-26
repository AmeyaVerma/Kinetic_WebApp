-- 0213: each person's theme choice (Light, Dark or Auto), remembered across sign-outs and devices (RKS U1).
-- The existing "Users can update own profile" policy already lets a person change their own row, and guard_profile_self_update
-- (0137) only blocks role, company, status and active company, so no policy or trigger change is needed.
alter table public.profiles add column if not exists theme_pref text;
alter table public.profiles drop constraint if exists profiles_theme_pref_check;
alter table public.profiles add constraint profiles_theme_pref_check check (theme_pref is null or theme_pref in ('light', 'dark', 'auto'));
