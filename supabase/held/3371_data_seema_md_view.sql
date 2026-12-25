-- 3371 DATA (F19, F160, 25 Dec 2026): Seema gets the MD view at RKS, the same one as Capt. Khurana. One record:
--   memberships of Seema (75e73303-...) at RKS (1aca8f16-...): simple_view false -> true.
-- Screens only. Her role stays admin and nothing she may do in the database changes. Her Kinetic screens do not change.
-- Apply it together with the new screens or after them: with the old screens this view has no SOA page.
do $x$
begin
  update public.memberships set simple_view = true
   where user_id = '75e73303-a118-4169-a636-e74549d5e03e' and tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and role = 'admin';
  if not found then raise exception 'Seema is not an admin of RKS here, so nothing was changed.'; end if;
end $x$;
