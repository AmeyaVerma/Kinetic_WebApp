-- Undo 3731: the two sets without the five boxes. Nobody's own rights are touched. Run before the undo of 3622.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
update public.access_sets set keys = array(select x from unnest(keys) with ordinality u(x, o) where x not in ('master.agents.remove.use', 'master.cfs.remove.use', 'master.empty_yards.remove.use', 'master.parties.remove.use', 'master.vendors.remove.use') order by o)
 where company_kind = 'kinetic' and name in ('Documents', 'Accounts');
delete from public._functions_before where migration = 3731;
