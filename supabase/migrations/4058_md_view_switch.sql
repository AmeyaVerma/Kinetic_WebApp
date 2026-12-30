-- 4058 · "MD view" in the name menu (Siddharth, 30 Dec): "I want an MD view option in a drop down settings" · "it's only for me ... Seema ma'am should have an MD view option too".
-- Who may switch is kept per company on the membership. Screens only: no right changes. Whoever has the simple view all the time (simple_view) needs no switch.
-- Undo: 4058_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4058 and signature = '(done)') then raise exception '4058 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s';
alter table public.memberships add column md_switch boolean not null default false;
comment on column public.memberships.md_switch is '4058: this Admin has "MD view" in the name menu, and "Normal view" to go back.';
update public.memberships set md_switch = true
 where user_id in ('594349ec-eea9-40e1-82c9-3cf75ec36ac2', '75e73303-a118-4169-a636-e74549d5e03e') and role = 'admin' and tenant_id in ('1aca8f16-a17c-4a99-96a9-a67302d0a430', '346b813c-572d-487a-ba55-e800f04753fd');
insert into public._functions_before (migration, signature, body) values (4058, '(done)', 'select 1');
notify pgrst, 'reload schema';
