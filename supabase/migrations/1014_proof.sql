-- Rolled-back proof for 1014 (run from supabase/migrations with psql, on a copy or on live with Ameya's yes). Nothing is kept.
begin;
\i 1014_klf_same_rules_as_rks.sql

-- 1. Which company runs the RKS freight rules: RKS and Kinetic yes, Fedrex no.
select t.name, public.ff_rules_tenant(t.id) as ff_rules, public.is_rks_tenant(t.id) as is_rks from public.tenants t order by t.name;

-- 2. Invoice side: RKS always; Kinetic only for a freight invoice (no NVOCC booking); Fedrex never.
select t.name,
       public.ff_rks_invoice(t.id, null) as freight_invoice,
       public.ff_rks_invoice(t.id, gen_random_uuid()) as nvocc_invoice
  from public.tenants t order by t.name;
-- expected: Fedrex f f | Kinetic Line t f | RKS Global Logistics t t

-- 3. None of the 1014 functions still asks for the RKS company by name.
select p.proname
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('guard_ff_booking_edit','request_booking_change','request_booking_hold','request_booking_resume','request_booking_reopen',
     'rks_hold_booking','set_ff_flag','ff_hazardous_approval','request_detention_waiver_release','request_agent_charge_change',
     'rks_add_customer_or_agent','rks_master_add','route_master_change','guard_close_step_admin','guard_money_step_admin',
     'ff_doc_step_date_trg','guard_arrival_notice_docs','ff_request_tick_trg','guard_ff_print_edit','save_bl_check',
     'agent_rates_context','save_agent_rates','ff_m6_link_agent_line','rks_agent_line_matches','rks_at_risk','rks_booking_suggestions',
     'rks_cost_estimate','rks_customer_360','rks_smart_search','rks_today_items','rks_warnings','_rks_ok','rks_customer_account',
     'rks_free_days_staff','rks_arrival_blocked','tg_notification_no_money','tg_outbox_no_money','create_tax_invoice','guard_note_issue',
     'request_invoice_release','request_mark_paid','enter_vendor_bill','invoice_due_from_credit_days','tg_invoice_line_needs_rate')
   and p.prosrc ~ 'is_rks_tenant\(|ilike ''rks%''';
-- expected: create_tax_invoice (its Proforma numbering line stays per company on purpose) and guard_note_issue
-- (its first line already read 'RKS, or a freight note of a company with ff_rks_rules on' before 1014)

-- 4. Still RKS-only on purpose (numbering, identity, Zoho, admin tools): listed so a change is noticed.
select p.proname from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.prosrc ~ 'is_rks_tenant\(|ilike ''rks%''' and p.proname not in ('is_rks_tenant','_require_rks_admin','fin_kind','ff_rks_invoice','ff_rules_tenant')
 order by 1;

rollback;
