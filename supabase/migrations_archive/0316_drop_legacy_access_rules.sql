-- 0316  KP7 step 5a: the old role-based access rules are gone for good. Nothing reads them: every company decides by ticks (ticks_tenant is on for RKS, Kinetic and Fedrex).
-- Dropped: access_shadow_diff (old-vs-new comparison tool), access_old, access_legacy_term, legacy_matrix, access_fn_roles, and the table access_legacy_rules (496 rows, only read by those functions).
-- Proved in a rolled-back run first: the drops succeed with no CASCADE, so nothing else depended on them.
drop function public.access_shadow_diff();
drop function public.access_old(uuid, uuid, text, text);
drop function public.access_legacy_term(uuid, uuid, text, text);
drop function public.legacy_matrix(text, text);
drop function public.access_fn_roles(text);
drop table public.access_legacy_rules;
