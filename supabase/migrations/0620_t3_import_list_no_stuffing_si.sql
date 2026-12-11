-- T3 12 Lifecycle (redesign). Not applied by T3: Ameya applies it. T4 owns the step lists; if T4 rewrites the import list, T4's file wins.
-- Screen 12: imports never show stuffing or SI steps. Switch them off on RKS import lists. Ticks already made stay in the history.
update public.lifecycle_steps s
   set active = false
 where s.direction = 'Import'
   and s.code in ('imp_stuffing', 'imp_si_draft', 'imp_si_confirmed')
   and s.active
   and public.is_rks_tenant(s.tenant_id);
