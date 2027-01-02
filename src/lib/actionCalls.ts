/**
 * Which requests are something a person did (a save, a tick, a payment, an upload) and which only read. Reads through a database function are POSTs too, so
 * the function's name decides. Used to say "your last action was not saved" when the connection drops (F201) and to keep a refused step in the error log (F197).
 * Pure: tests/health/run.mjs checks it against every function the app calls.
 */
const VERBS = new Set(('accept add allocate allow apply approve assign ask attach cancel clear close comment confirm convert copy create decide delete discard dismiss drop edit end '
  + 'enter fill finish forget grant grants hide import invite issue keep link mark mark_paid match merge move open override pay pick post propose publish purge push raise reclose record refund reject release '
  + 'remove reopen reply report request reset restore resume reuse revoke roll save say send set sign skip submit take tick undo unlink untick update upload void withdraw transfer deactivate').split(' '))
// functions that change something without a verb in the name
const ALSO = new Set(['timeline_reason', 'quick_booking', 'incentive_mark_paid', 'incentive_mark_undo', 'kl_roll_over', 'ff_roll_over', 'purchase_doc_details_set', 'cfs_make_receipt', 'rks_make_receipt', 'rks_new_booking', 'rks_new_booking_once', 'new_quotation', 'portal_new_thread', 'rks_tax_override', 'rks_do_credit_yes', 'rks_free_day_action', 'cfs_master_review', 'review_costing', 'statement_create', 'admin_workbook_drop_column', 'soa_no_carry', 'soa_customer_step', 'portal_staff_login_role', 'staff_ask_document', 'bl_use_value', 'invoice_payment_link', 'bl_learned_place_off', 'mfa_make_backup_codes', 'change_sailing_dates', 'change_booking_dates', 'rks_do_remind'])
// reads whose name holds a verb, and calls the app makes by itself: nobody pressed anything
const NOT = new Set(['link_suggestions', 'rks_release_hold', 'party_merge_preview', 'party_merge_proposals', 'purchase_pick_list', 'bank_match_state', 'bank_open_docs', 'kl_slot_rate_match', 'year_open_bookings', 'cfs_person_grants',
  'person_grants', 'my_closed_date_grant_until', 'claim_invoice_edit', 'release_invoice_edit', 'release_my_invoice_edits', 'record_login', 'record_login_failure', 'record_history', 'record_bl_label', 'record_doc_check', 'save_bl_check_quiet', 'bl_si_read_save',
  'bl_layout_hint_save', 'bl_layout_hint_remove', 'set_voyage_dates_seen', 'notifications_mark_read', 'push_subscribe', 'push_unsubscribe', 'issue_otp', 'log_send', 'zoho_bank_feed_seen', 'sign_in_end', 'admin_kyc_upload_path', 'agent_report_money', 'fx_can_edit', 'last_update_of', 'rks_export_bl_release', 'rks_pay_gaps', 'unpaid_release_invoices', 'rks_approved_sell_lines'])
// a name that ends like this asks a question ("rks_do_release_block")
const QUESTION = /_(block|blocks|blocked|blockers|blocked_reason|state|states|status|statuses|list|lists|count|counts|preview|detail|details|waiting|setup|settings|for|problem|problems|needed|check|gate|report|due|data|until|many|asks|prefs|booking_view)$/
const NOT_QUESTION = new Set(['work_set_status', 'confirm_bl_check', 'kyc_save_details', 'kl_set_do_check'])

// tables the app writes to by itself
const OWN_TABLES = /\/rest\/v1\/(client_errors|notification_reads|push_subscriptions|user_devices|login_history|user_prefs|ui_prefs|profiles)\b/

export function isActionCall(url: string, method: string | undefined): boolean {
  const m = (method ?? 'GET').toUpperCase()
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS' || url.includes('/auth/v1/')) return false
  const rpc = url.match(/\/rest\/v1\/rpc\/([a-z0-9_]+)/i)?.[1]
  if (rpc) {
    if (NOT.has(rpc)) return false
    if (ALSO.has(rpc) || NOT_QUESTION.has(rpc)) return true
    if (QUESTION.test(rpc) && !/^(set|save|add|delete|decide|request|mark)_/.test(rpc)) return false
    return rpc.split('_').some((w) => VERBS.has(w))
  }
  if (url.includes('/rest/v1/')) return !OWN_TABLES.test(url)
  if (url.includes('/storage/v1/')) return !/\/object\/(sign|list|info)\b/.test(url)
  return false // our own server functions show their own answer on the page
}
