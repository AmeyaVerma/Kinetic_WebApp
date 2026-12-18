-- 1013 Kinetic: approval-type keys for the request types 1005, 1006 and 1010 added.
-- guard_approval_decision lets someone decide an approval only when appr_use(type) is true, which needs the key
-- appr.type.<type>.use in access_catalogue. 1005 (dnd_waiver), 1006 (do_release) and 1010 (the 12 portal_* types)
-- added the types but not the keys, so on Kinetic nobody, Admin included, could approve or reject them.
-- Rows only: company 'kinetic', the same shape as the other Kinetic approval types (view, then use that requires view).
-- No function, policy or existing row changes, so RKS and Fedrex behave as before (these types never occur there).
-- Staff still need their own ticks (access_grants) before they can decide; Admin can decide once the key exists.

insert into public.access_catalogue (key, company, page, label, kind, requires, sort)
select 'appr.type.' || t.type || '.view', 'kinetic', 'Approvals', 'Approval type: ' || t.label || ': see', 'view', null, 4100 + t.n * 2 - 1
  from (values (1, 'dnd_waiver', 'Detention waiver (days)'),
               (2, 'do_release', 'Release before payment'),
               (3, 'portal_si', 'Portal: shipping instructions'),
               (4, 'portal_vgm', 'Portal: VGM'),
               (5, 'portal_bl_approve', 'Portal: customer approved the HBL draft'),
               (6, 'portal_bl_change', 'Portal: HBL change (customer)'),
               (7, 'portal_waiver', 'Portal: waiver request'),
               (8, 'portal_do_request', 'Portal: DO request'),
               (9, 'portal_payment_proof', 'Portal: payment proof'),
               (10, 'portal_gate_event', 'Portal: gate move reported by the agent'),
               (11, 'portal_survey', 'Portal: survey reported by the agent'),
               (12, 'portal_soa_dispute', 'Portal: agent disputes a statement line'),
               (13, 'portal_soa_confirm', 'Portal: agent confirmed the statement'),
               (14, 'portal_hbl_change', 'Portal: HBL change (agent)')) t(n, type, label)
on conflict (key) do nothing;

insert into public.access_catalogue (key, company, page, label, kind, requires, sort)
select replace(c.key, '.view', '.use'), 'kinetic', 'Approvals', replace(c.label, ': see', ': do'), 'use', c.key, c.sort + 1
  from public.access_catalogue c
 where c.key in ('appr.type.dnd_waiver.view', 'appr.type.do_release.view', 'appr.type.portal_si.view', 'appr.type.portal_vgm.view',
                 'appr.type.portal_bl_approve.view', 'appr.type.portal_bl_change.view', 'appr.type.portal_waiver.view',
                 'appr.type.portal_do_request.view', 'appr.type.portal_payment_proof.view', 'appr.type.portal_gate_event.view',
                 'appr.type.portal_survey.view', 'appr.type.portal_soa_dispute.view', 'appr.type.portal_soa_confirm.view',
                 'appr.type.portal_hbl_change.view')
on conflict (key) do nothing;
