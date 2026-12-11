-- 0600 (T1, RKS redesign): Appearance (Light / Dark / Same as computer) saved on the person, not the browser (spec section 2, screen 28).
-- The column already exists as profiles.theme_pref from 0213 ('light' | 'dark' | 'auto', where auto = Same as computer),
-- and the app reads and writes it (src/lib/themePref.ts). So no new `appearance` column is added: this file only makes sure
-- theme_pref and its check are there. Safe to run more than once; a no-op where 0213 is applied.
-- The existing "Users can update own profile" policy lets a person change their own row; guard_profile_self_update (0137)
-- does not block this column.
alter table public.profiles add column if not exists theme_pref text;
alter table public.profiles drop constraint if exists profiles_theme_pref_check;
alter table public.profiles add constraint profiles_theme_pref_check check (theme_pref is null or theme_pref in ('light', 'dark', 'auto'));
comment on column public.profiles.theme_pref is 'Appearance: light, dark or auto (Same as computer). Saved per person; localStorage only paints the first frame.';
