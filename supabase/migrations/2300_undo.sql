-- 2300 undo: puts anon's call right back and removes the pinned search_path from the 26 helpers.
begin;
grant execute on function public.party_gstin_gap(uuid) to anon;
do $$
declare f text;
begin
  foreach f in array array[
    '_bank_confidence(integer)','_docs_required_default(text)','ff_fpod_differs(text,text)','ff_keydate_code(text,text)','ff_keydate_col(text,text)',
    'is_invoice_step_code(text)','job_order_default_body()','kl_booking_size_group(text,text)','kl_box_port(public.containers)','kl_doc_no(text,text,integer)',
    'kl_equipment_class(text)','kl_fleet_group(text)','kl_legacy_status(text,text)','kl_local_date(timestamp with time zone)','kl_money_key(text)',
    'kl_portal_clean(jsonb)','kl_portal_request_allowed(text,text)','kl_size_group(text,text)','master_keys(text)','portal_email_types()',
    'portal_mask(text)','portal_request_area(text)','rks_sensitive_key(text)','role_grant_admin_only_guard()','tg_hs_code_no_dot()','user_change_guard()'
  ] loop
    execute format('alter function public.%s reset search_path', f);
  end loop;
end $$;
commit;
