-- 2801 (Siddharth, 22 Dec, access plan): Seema Singh Khurana works in RKS and Kinetic only, not Fedrex. Undo: 2801_undo.sql.
create table if not exists public._membership_2801_before as select * from public.memberships where id = '1cf9d042-06b4-4c1a-8af6-1b342bbdf6ea';
revoke all on public._membership_2801_before from anon, authenticated;
delete from public.memberships where id = '1cf9d042-06b4-4c1a-8af6-1b342bbdf6ea';
update public.profiles p set active_tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'
 where p.name = 'Seema Singh Khurana' and p.active_tenant_id = (select tenant_id from public._membership_2801_before limit 1);
