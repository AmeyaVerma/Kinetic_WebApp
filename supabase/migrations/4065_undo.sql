-- Undo of 4065. Certificates that carry the signature keep it. The list of who signed which goes to _data_before_4065.
set local lock_timeout = '5s';
do $u$ begin if not exists (select 1 from public._functions_before where migration = 4065) then raise exception '4065 has not been run. Nothing was changed.'; end if; end $u$;
drop table if exists public._data_before_4065;
create table public._data_before_4065 as select * from public.cert_signed;
alter table public._data_before_4065 enable row level security;
revoke all on public._data_before_4065 from public, anon, authenticated;
drop function public._cert_sign_keep(text, uuid, text, text), public.cert_sign_start(text), public._cert_sign_facts(text);
drop table public.cert_signed;
delete from public._functions_before where migration = 4065;
notify pgrst, 'reload schema';
