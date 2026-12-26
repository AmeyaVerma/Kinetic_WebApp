-- Undo 3620: the function bodies as they were (the company is read from its name again), the two new functions and the switches go. The mark on the company row stays, unused.
-- Run it only after the undos of 3621 and later: they use feature_on.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3620 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3620;
drop function if exists public.my_features(), public.feature_on(uuid, text);
delete from public.kl_settings where key in (
  'salary', 'report_problem', 'mail_needs_sender', 'credit_limit_off', 'comment_tick', 'portal_money_roles',
  'nv_profit', 'freight_profit', 'finance_nvocc', 'owed_one_figure', 'unbilled_one_list', 'rates_missing', 'freight_soa', 'money_screens', 'customer_summary_nvocc', 'enquiry_calls',
  'purchase_once', 'bank_nvocc', 'payment_checks', 'cash_limit', 'no_bank_line', 'money_history', 'issued_copy', 'payment_step', 'notes_like_rks', 'nv_bill_types', 'freight_certificate', 'file_rules', 'bl_check',
  'booking_top', 'nv_booking_top', 'nv_glance', 'pass_to', 'next_move', 'alerts_by_job', 'booking_lists', 'sailing_dates', 'nv_history', 'hide_records', 'booking_small', 'hold_reasons', 'invoicing_tab_tick', 'done_motion',
  'my_work', 'delivery_orders', 'one_home', 'md_view', 'menu_fit', 'everything', 'search_more',
  'nv_freight_certificate', 'nv_icd_no_cfs', 'zoho_open_list');
notify pgrst, 'reload schema';
