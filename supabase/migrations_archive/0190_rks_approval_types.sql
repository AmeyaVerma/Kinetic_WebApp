-- 0190 The approvals type list did not include the two types raised by 0185: hazardous cargo (Admin approval) and a booking delete (second Admin).
alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type = any (array[
  'bl_edit','invoice','repair_estimate','booking_request','credit_note','credit_hold','blacklist','agent_gate','leave_request','booking_field_edit','ff_field_edit',
  'party_document','booking_costing','portal_account','bl_draft_inputs','bl_draft_to_real','hs_code_addition','document_request','amendment_request','master_change',
  'mark_as_paid','document_fee_change','quotation_margin','vendor_bill_variance','discount','invoice_release','identity_change','hazardous_cargo','booking_delete']));
