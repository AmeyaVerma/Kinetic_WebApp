-- 1014 Kinetic freight forwarding (KLF) runs the same database rules as RKS.
-- Ameya, 13 Dec: "make the Kinetic company's freight forwarding exactly same to same as RKS". The spec (P0) already says
-- Kinetic Line = RKS + the NVOCC module, and every RKS screen is shared with Kinetic (useRksLook / useFfKind). But many
-- server rules still ask is_rks_tenant() (the company NAME starts with RKS), so on Kinetic those rules either returned
-- nothing (warnings, at-risk, today list, smart search, customer 360, free days for staff, agent and customer counts)
-- or kept the older Kinetic approvals that RKS dropped in 0837, 0838 and 0839.
--
-- What this does: in each function below, only the RKS check changes; nothing else in the function moves.
--   * Freight booking rules and reads: is_rks_tenant(x) -> ff_rules_tenant(x). ff_rules_tenant is true for RKS (always)
--     and for any company with tenants.ff_rks_rules on, which today is Kinetic only. Fedrex is off, so Fedrex is unchanged.
--   * Invoice-side rules (0839): new ff_rks_invoice(tenant, booking_id). True for RKS, and for Kinetic only when the invoice
--     is NOT on an NVOCC booking (booking_id null; KLF invoices carry ff_shipment_id). NVOCC invoices keep Kinetic's approvals (KP4).
-- RKS is unchanged: every swapped check is still true for RKS.
--
-- Deliberately NOT changed (company data or company-wide, not freight forwarding):
--   numbering (assign_ff_ref KLF series, save_invoice PF/CN/DN prefixes, create_tax_invoice KLINV Proforma series),
--   company identity change (request_invoice_identity_change), Zoho (zoho_begin_bill, P6), access and ticks
--   (my_access, access_new, person_grants, set_grant: 1001 already locks Kinetic money keys), Finance gates (fin_*),
--   party master triggers (parties_roles_aliases_trg, party_type_from_country_gstin), agent-party sync (agent_party_link,
--   Kinetic's 9 agents have no party yet: needs Ameya's choice), admin tools (clear_test_data, reset_counters, readiness,
--   backup, outbox expiry), quotations (submit_quotation: quotes stay outside the ERP), kyc_decide, tg_m6_rks_no_kinetic.
--
-- How: each change reads today's live text with pg_get_functiondef, checks the exact old text is there the expected
-- number of times, swaps it, and re-creates the function (owner, grants, security definer and search_path are kept).
-- If any function has drifted from what this file expects, the whole file stops and nothing changes.
-- Proof: 1014_proof.sql.

create or replace function public.ff_rks_invoice(p_tenant uuid, p_booking uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.is_rks_tenant(p_tenant) or (public.ff_rules_tenant(p_tenant) and p_booking is null)
$$;
comment on function public.ff_rks_invoice(uuid, uuid) is '1014: invoice-side RKS rules apply (RKS, or a freight (non-NVOCC) invoice of a company with ff_rks_rules on)';

create or replace function pg_temp.klf_swap(p_fn text, p_old text, p_new text, p_count int default 1) returns void
language plpgsql as $$
declare v_oid oid; d text; n int;
begin
  if position('(' in p_fn) > 0 then
    v_oid := p_fn::regprocedure;
  else
    select min(p.oid), count(*) into v_oid, n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = p_fn;
    if n <> 1 then raise exception '1014: % has % versions, name the arguments', p_fn, n; end if;
  end if;
  d := pg_get_functiondef(v_oid);
  n := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
  if n <> p_count then
    raise exception '1014: % has % copies of [%], expected %. Nothing was changed.', p_fn, n, p_old, p_count;
  end if;
  execute replace(d, p_old, p_new);
end $$;

-- ---------------------------------------------------------------------------
-- A. Freight booking rules (0837, 0838 and earlier RKS rules): staff do directly what RKS staff do
-- ---------------------------------------------------------------------------
select pg_temp.klf_swap('guard_ff_booking_edit', $o$if public.is_rks_tenant(new.tenant_id) and public.acc_gate($o$, $n$if public.ff_rules_tenant(new.tenant_id) and public.acc_gate($n$);
select pg_temp.klf_swap('request_booking_change', $o$if public.is_rks_tenant(s.tenant_id) and public.acc_gate($o$, $n$if public.ff_rules_tenant(s.tenant_id) and public.acc_gate($n$);
select pg_temp.klf_swap('request_booking_hold', $o$if public.is_rks_tenant(s.tenant_id) then perform$o$, $n$if public.ff_rules_tenant(s.tenant_id) then perform$n$);
select pg_temp.klf_swap('request_booking_resume', $o$if public.is_rks_tenant(s.tenant_id) then perform$o$, $n$if public.ff_rules_tenant(s.tenant_id) then perform$n$);
select pg_temp.klf_swap('request_booking_reopen', $o$(public.is_rks_tenant(s.tenant_id) and public.acc_gate($o$, $n$(public.ff_rules_tenant(s.tenant_id) and public.acc_gate($n$);
select pg_temp.klf_swap('rks_hold_booking', $o$(public.is_rks_tenant(s.tenant_id) and public.acc_gate($o$, $n$(public.ff_rules_tenant(s.tenant_id) and public.acc_gate($n$);
select pg_temp.klf_swap('set_ff_flag', $o$and not (public.is_rks_tenant(s.tenant_id) and public.acc_gate($o$, $n$and not (public.ff_rules_tenant(s.tenant_id) and public.acc_gate($n$);
-- RKS raises no hazardous-cargo approval for a freight booking (0837); Kinetic's KLF now matches. NVOCC hazardous (bk_haz_approval, 1012) is separate and unchanged.
select pg_temp.klf_swap('ff_hazardous_approval', $o$and not public.is_rks_tenant(new.tenant_id) then -- 0837$o$, $n$and not public.ff_rules_tenant(new.tenant_id) then -- 0837; 1014: KLF follows RKS, no approval$n$);
-- Admin only on RKS (staff cannot ask): detention waiver on a freight booking, agent agreed charges
select pg_temp.klf_swap('request_detention_waiver_release', $o$if public.is_rks_tenant(public.auth_tenant_id()) and not public.is_admin() then -- 0837$o$, $n$if public.ff_rules_tenant(public.auth_tenant_id()) and not public.is_admin() then -- 0837$n$);
select pg_temp.klf_swap('request_agent_charge_change', $o$if public.is_rks_tenant(public.auth_tenant_id()) and not public.is_admin() then -- 0837$o$, $n$if public.ff_rules_tenant(public.auth_tenant_id()) and not public.is_admin() then -- 0837$n$);
-- Masters added from a booking: RKS staff add directly (0837)
select pg_temp.klf_swap('rks_add_customer_or_agent', $o$and not public.is_rks_tenant(v_ten); -- 0837$o$, $n$and not public.ff_rules_tenant(v_ten); -- 0837$n$);
select pg_temp.klf_swap('rks_master_add', $o$and not public.is_rks_tenant(v_ten); -- 0837$o$, $n$and not public.ff_rules_tenant(v_ten); -- 0837$n$);
select pg_temp.klf_swap('route_master_change', $o$if public.is_rks_tenant(coalesce($o$, $n$if public.ff_rules_tenant(coalesce($n$);
-- Lifecycle: closing step and money steps are Admin only; steps tick from documents; arrival notice needs its documents
select pg_temp.klf_swap('guard_close_step_admin', $o$and public.is_rks_tenant(new.tenant_id) and coalesce(public.auth_role()$o$, $n$and public.ff_rules_tenant(new.tenant_id) and coalesce(public.auth_role()$n$);
select pg_temp.klf_swap('guard_money_step_admin', $o$and public.is_rks_tenant(r.tenant_id)$o$, $n$and public.ff_rules_tenant(r.tenant_id)$n$);
select pg_temp.klf_swap('ff_doc_step_date_trg', $o$not public.is_rks_tenant(s.tenant_id)$o$, $n$not public.ff_rules_tenant(s.tenant_id)$n$);
select pg_temp.klf_swap('guard_arrival_notice_docs', $o$not public.is_rks_tenant(new.tenant_id) then return new;$o$, $n$not public.ff_rules_tenant(new.tenant_id) then return new;$n$);
select pg_temp.klf_swap('ff_request_tick_trg', $o$public.is_rks_tenant(new.tenant_id) and not coalesce(new.is_test$o$, $n$public.ff_rules_tenant(new.tenant_id) and not coalesce(new.is_test$n$);
-- HBL released: staff change printed fields with a reason, no Admin (0839)
select pg_temp.klf_swap('guard_ff_print_edit', $o$and not public.is_rks_tenant(new.tenant_id) then -- 0839$o$, $n$and not public.ff_rules_tenant(new.tenant_id) then -- 0839$n$);
-- BL check: who is told (RKS does not notify the sales owner)
select pg_temp.klf_swap('save_bl_check', $o$not public.is_rks_tenant(f.tenant_id)$o$, $n$not public.ff_rules_tenant(f.tenant_id)$n$);
-- Agent rates per container type counted from the booked boxes; agent line linking
select pg_temp.klf_swap('agent_rates_context', $o$public.is_rks_tenant(v_t)$o$, $n$public.ff_rules_tenant(v_t)$n$, 3);
select pg_temp.klf_swap('save_agent_rates', $o$if public.is_rks_tenant(v_t) then$o$, $n$if public.ff_rules_tenant(v_t) then$n$);
select pg_temp.klf_swap('ff_m6_link_agent_line', $o$if not public.is_rks_tenant(new.tenant_id) then return new;$o$, $n$if not public.ff_rules_tenant(new.tenant_id) then return new;$n$);
select pg_temp.klf_swap('rks_agent_line_matches', $o$where public.is_rks_tenant(s.tenant_id)$o$, $n$where public.ff_rules_tenant(s.tenant_id)$n$);

-- ---------------------------------------------------------------------------
-- B. Reads the shared screens call. On Kinetic these returned nothing until now.
-- ---------------------------------------------------------------------------
select pg_temp.klf_swap('rks_at_risk', $o$exists (select 1 from public.tenants t where t.id = v_t and t.name ilike 'rks%')$o$, $n$public.ff_rules_tenant(v_t)$n$);
select pg_temp.klf_swap('rks_booking_suggestions', $o$exists (select 1 from public.tenants t where t.id = v_t and t.name ilike 'rks%')$o$, $n$public.ff_rules_tenant(v_t)$n$);
select pg_temp.klf_swap('rks_cost_estimate', $o$exists (select 1 from public.tenants t where t.id = v_t and t.name ilike 'rks%')$o$, $n$public.ff_rules_tenant(v_t)$n$);
select pg_temp.klf_swap('rks_customer_360', $o$exists (select 1 from public.tenants t where t.id = v_t and t.name ilike 'rks%')$o$, $n$public.ff_rules_tenant(v_t)$n$);
select pg_temp.klf_swap('rks_smart_search', $o$exists (select 1 from public.tenants t where t.id = v_t and t.name ilike 'rks%')$o$, $n$public.ff_rules_tenant(v_t)$n$);
select pg_temp.klf_swap('rks_today_items', $o$exists (select 1 from public.tenants t where t.id = v_t and t.name ilike 'rks%')$o$, $n$public.ff_rules_tenant(v_t)$n$);
select pg_temp.klf_swap('rks_warnings', $o$exists (select 1 from public.tenants t where t.id = public.auth_tenant_id() and t.name ilike 'rks%')$o$, $n$public.ff_rules_tenant(public.auth_tenant_id())$n$);
-- _rks_ok() gates the agent and customer counts (rks_agent_booking_stats, rks_agent_list_stats, rks_booking_volumes, ...)
select pg_temp.klf_swap('_rks_ok', $o$exists (select 1 from public.tenants t where t.id = public.auth_tenant_id() and t.name ilike 'rks%')$o$, $n$public.ff_rules_tenant(public.auth_tenant_id())$n$);
select pg_temp.klf_swap('rks_customer_account', $o$not public.is_rks_tenant(v_t)$o$, $n$not public.ff_rules_tenant(v_t)$n$);
select pg_temp.klf_swap('rks_free_days_staff', $o$not public.is_rks_tenant(public.auth_tenant_id())$o$, $n$not public.ff_rules_tenant(public.auth_tenant_id())$n$);
select pg_temp.klf_swap('rks_arrival_blocked', $o$and public.is_rks_tenant(f.tenant_id)$o$, $n$and public.ff_rules_tenant(f.tenant_id)$n$);

-- ---------------------------------------------------------------------------
-- C. Staff never see money in notifications or emails (RKS rule 0655). Kinetic staff now get the same scrub.
-- ---------------------------------------------------------------------------
select pg_temp.klf_swap('tg_notification_no_money', $o$public.is_rks_tenant(new.tenant_id) and not public.money_visible_for$o$, $n$public.ff_rules_tenant(new.tenant_id) and not public.money_visible_for$n$);
select pg_temp.klf_swap('tg_outbox_no_money', $o$public.is_rks_tenant(new.tenant_id) and not public.money_visible_for$o$, $n$public.ff_rules_tenant(new.tenant_id) and not public.money_visible_for$n$);

-- ---------------------------------------------------------------------------
-- D. Invoice side (0839, 0892, rate rule): freight invoices only. NVOCC invoices (booking_id set) keep Kinetic's approvals.
-- ---------------------------------------------------------------------------
select pg_temp.klf_swap('create_tax_invoice', $o$if not public.is_rks_tenant(inv.tenant_id) -- 0839$o$, $n$if not public.ff_rks_invoice(inv.tenant_id, inv.booking_id) -- 0839$n$);
select pg_temp.klf_swap('create_tax_invoice', $o$and not public.is_rks_tenant(inv.tenant_id) then -- 0839$o$, $n$and not public.ff_rks_invoice(inv.tenant_id, inv.booking_id) then -- 0839$n$);
select pg_temp.klf_swap('guard_note_issue', $o$or public.is_rks_tenant(new.tenant_id)) and new.note_approved_at$o$, $n$or public.ff_rks_invoice(new.tenant_id, new.booking_id)) and new.note_approved_at$n$);
select pg_temp.klf_swap('request_note_approval(uuid,text)', $o$v_direct := public.is_rks_tenant(inv.tenant_id); -- 0839$o$, $n$v_direct := public.ff_rks_invoice(inv.tenant_id, inv.booking_id); -- 0839$n$);
select pg_temp.klf_swap('request_invoice_release', $o$v_direct := public.is_rks_tenant(inv.tenant_id); -- 0839$o$, $n$v_direct := public.ff_rks_invoice(inv.tenant_id, (select x.booking_id from public.invoices x where x.id = inv.id)); -- 0839$n$);
select pg_temp.klf_swap('request_mark_paid', $o$v_direct := public.is_rks_tenant(v_inv.tenant_id); -- 0839$o$, $n$v_direct := public.ff_rks_invoice(v_inv.tenant_id, v_inv.booking_id); -- 0839$n$);
-- vendor bills sit on ff_vendor_lines (freight only)
select pg_temp.klf_swap('enter_vendor_bill', $o$v_direct := public.is_rks_tenant(l.tenant_id); -- 0839$o$, $n$v_direct := public.ff_rules_tenant(l.tenant_id); -- 0839$n$);
select pg_temp.klf_swap('invoice_due_from_credit_days', $o$if not public.is_rks_tenant(new.tenant_id) then return new;$o$, $n$if not public.ff_rks_invoice(new.tenant_id, new.booking_id) then return new;$n$);
select pg_temp.klf_swap('tg_invoice_line_needs_rate', $o$if v_ten is null or not public.is_rks_tenant(v_ten) then$o$, $n$if v_ten is null or not public.ff_rks_invoice(v_ten, (select i.booking_id from public.invoices i where i.id = new.invoice_id)) then$n$);

drop function pg_temp.klf_swap(text, text, text, int);
