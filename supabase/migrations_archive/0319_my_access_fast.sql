-- 0319: my_access() fast (all companies).
-- Cause: my_access() called can() once per key (496 times); each can() re-worked out the person's company and role, so one call took 1 to 2 seconds
-- (Admin 1.7 s, Staff 1.1 s). The app asks for it on every page and from many components at once, calls timed out, and a Staff person then got an empty tick list:
-- the menu showed only Home and Settings. Fix: work out company and role once and read the person's grants once. Same answer key for key
-- (proved equal to can() for Admin and Staff in RKS, Kinetic and Fedrex); now about 5 ms.
begin;
create or replace function public.my_access()
 returns table(key text) language sql stable security definer set search_path to 'public' as $function$
  with me as (select auth.uid() as uid, public.auth_tenant_id() as ten, public.auth_role() as role),
  mine as (select g.key from public.access_grants g, me where g.tenant_id = me.ten and g.user_id = me.uid)
  select c.key from public.access_catalogue c, me
   where me.uid is not null and me.role is not null and me.role not in ('customer', 'agent')
     and (me.role = 'admin'
          or (c.key in (select key from mine) and (c.requires is null or c.requires in (select key from mine))))
   order by c.sort
$function$;
commit;
