-- 0560 Full check #11 (TEST 9, 11 Dec): a Fedrex Admin and a locked login could read Kinetic's vendors.
-- Cause: the read rule of these company masters is "shared master readable" = is_member_of_any(), which asks only whether the person has a
-- membership somewhere. It does not ask whether the login is active (a locked login, or one that has not accepted the data-use notice, still
-- has its membership rows), and it does not look at the company the person is working in (a person who works in Fedrex and is also a member
-- of Kinetic reads Kinetic's rows while Fedrex is open). The RKS-only rule from 0178 (rks_company_only) does not cover either case.
--
-- Fix: one RESTRICTIVE select rule on the same company masters. A row is read only by a login whose active company is known
-- (auth_tenant_id() is null for a locked login and for one still waiting on the data-use notice) and is not Fedrex (Fedrex has its own
-- cfs_* masters and never reads these). RKS and Kinetic sessions read exactly what they read today. Writes are unchanged.
-- Not applied to the live database. Apply once, in one transaction.
begin;

do $do$
declare t text;
begin
  foreach t in array array['vendors', 'surveyors', 'cfs', 'empty_depots'] loop
    if to_regclass('public.' || t) is not null and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'tenant_id') then
      execute format('drop policy if exists company_masters_open_company on public.%I', t);
      execute format('create policy company_masters_open_company on public.%I as restrictive for select to authenticated '
                  || 'using ((select public.auth_tenant_id()) is not null and not (select public.is_fedrex_tenant(public.auth_tenant_id())))', t);
    end if;
  end loop;
end $do$;

commit;

-- Check after applying (as a Fedrex Admin, then as a locked login): both should return 0.
--   select count(*) from public.vendors;
