-- 2807 (Siddharth, 22 Dec, access plan): "Yes same approvals": Kinetic invoices go through the same three approvals as RKS
-- (Seema Singh Khurana, Siddharth Singh, Capt. Rohit Khurana; proforma, tax invoice, credit and debit notes), copied from the RKS rules.
-- Kinetic invoices made before this moment are not touched (starts_at). Undo: 2807_undo.sql.
create or replace function public._rks_appr_rules(p_tenant uuid) returns public.rks_invoice_approval_rules
 language sql stable security definer set search_path = public as $$
  select r.* from public.rks_invoice_approval_rules r where r.tenant_id = p_tenant and (public.is_rks_tenant(p_tenant) or public.kl_tenant(p_tenant))
$$;

insert into public.rks_invoice_approval_rules (tenant_id, first_user, second_user, third_user, on_proforma, on_tax_invoice, on_credit_note, on_debit_note,
                                               proforma_covers_tax, starts_at, updated_at, skip_steps, admins_may_approve)
select '346b813c-572d-487a-ba55-e800f04753fd'::uuid, first_user, second_user, third_user, on_proforma, on_tax_invoice, on_credit_note, on_debit_note,
       proforma_covers_tax, now(), now(), skip_steps, admins_may_approve
  from public.rks_invoice_approval_rules where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'
on conflict (tenant_id) do nothing;

-- the approvals list names the booking: an RKS shipment, or now a Kinetic NVOCC booking
create or replace function public._rks_appr_json(p_approval uuid) returns jsonb
 language sql stable security definer set search_path = public as $function$
 select jsonb_build_object( 'id', a.id, 'invoice_id', a.invoice_id, 'doc_kind', a.doc_kind, 'status', a.status, 'step', a.step, 'seen', a.fingerprint,
  'ref', case when i.locked_at is not null then coalesce(i.erp_ref, i.invoice_no) else coalesce(a.sent_ref, i.erp_ref, i.invoice_no) end,
  'party', i.party_name, 'currency', i.currency, 'total', coalesce(i.grand_total, i.total_inr), 'invoice_date', i.invoice_date, 'ff_id', i.ff_shipment_id,
  'booking', coalesce((select s.ref from public.ff_shipments s where s.id = i.ff_shipment_id), (select b.booking_ref from public.bookings b where b.id = i.booking_id)),
  'sent_by', a.sent_by_name, 'sent_by_me', a.sent_by = auth.uid(), 'sent_note', a.sent_note, 'sent_at', a.sent_at, 'closed_at', a.closed_at,
  'final', a.finalised_at is not null or i.locked_at is not null, 'final_error', case when i.locked_at is null then a.final_error end,
  'for_me', a.status = 'Waiting' and public._rks_appr_may_decide(a.tenant_id, a.step),
  'latest', not exists (select 1 from public.rks_invoice_approvals b where b.invoice_id = a.invoice_id and b.sent_at > a.sent_at),
  'people', (select jsonb_agg(jsonb_build_object('step', n, 'name', coalesce(s.decided_by_name, public._rks_appr_name(public._rks_appr_user(a.tenant_id, n))), 'decision', s.decision, 'comment', s.comment, 'at', s.decided_at) order by n)
             from generate_series(1, 3) n left join public.rks_invoice_approval_steps s on s.approval_id = a.id and s.step = n where n <> all(a.skip_steps)))
 from public.rks_invoice_approvals a join public.invoices i on i.id = a.invoice_id where a.id = p_approval
$function$;
