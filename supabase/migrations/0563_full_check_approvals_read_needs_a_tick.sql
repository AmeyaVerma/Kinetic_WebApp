-- 0563 Full check #12 (TEST 9, 11 Dec): at Kinetic, staff with no approvals tick could read all 80 requests.
-- The read rule (rks_approvals_read, from 0178, rewritten in 0285 and 0310) lets a row through for anyone when its type has no
-- "appr.type.<type>.view" key in the catalogue. Types with no key today include booking_costing, quotation_margin, soa_reopen,
-- statement_reopen, leave_request and booking_delete, so every such request was open to every member. It also applied only where the
-- Freight FWD switch (ff_rules) is on, not where only the ticks switch (ticks_on) is.
--
-- New rule, wherever access runs on ticks (ticks_tenant: RKS, and Kinetic once ticks_on or ff_rules is set):
--   the person raised the request themselves, or
--   the type has its own View key and the person holds it (appr_view, as before), or
--   the type has no key and the person holds the Approvals page tick (appr.page.view).
-- Companies not on ticks keep their old rules. Admins are unchanged (acc_gate answers for them). Not applied to the live database.
begin;

drop policy if exists rks_approvals_read on public.approvals;
create policy rks_approvals_read on public.approvals as restrictive for select to authenticated
  using (
    not public.ticks_tenant(tenant_id)
    or requested_by_user = (select auth.uid())
    or case when exists (select 1 from public.access_catalogue c where c.key = 'appr.type.' || approvals.entity_type || '.view')
            then public.appr_view(entity_type, (select public.is_approver()))
            else public.acc_gate('appr.page.view', (select public.is_approver())) end
  );

commit;

-- Check after applying (as a Kinetic staff login with no approvals ticks): only that person's own requests come back.
--   select count(*) from public.approvals;
