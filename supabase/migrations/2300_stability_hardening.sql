-- 2300 (20 Dec 2026, stability check). NOT run on live: waits for Ameya's yes.
-- 1. party_gstin_gap(uuid) could be called by a signed-out visitor (anon) with a party id. Only signed-in staff use it, so anon loses it.
-- 2. 26 small helper functions had no fixed search_path (Supabase security warning). Each now pins search_path = public, pg_temp,
--    which is where everything they use already lives. Behaviour is unchanged.
begin;
revoke execute on function public.party_gstin_gap(uuid) from anon, public;
grant execute on function public.party_gstin_gap(uuid) to authenticated;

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
    execute format('alter function public.%s set search_path = public, pg_temp', f);
  end loop;
end $$;
commit;
