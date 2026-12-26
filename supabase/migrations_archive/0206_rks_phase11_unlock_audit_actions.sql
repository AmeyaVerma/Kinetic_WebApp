-- Fix for 0205: the audit trail only accepts listed actions, so BOOKING_UNLOCKED and BOOKING_RELOCKED were refused and the unlock rolled back.
-- NOT applied until Ameya says yes in the DEV chat.
alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action = any (array[
  'INSERT','UPDATE','DELETE','BL_SIGNED','SIGNING_PIN_SET','SIGNING_PIN_FAILED','SIGNING_LOCKED_OUT','DOCUMENT_DOWNLOADED','VIEW_AS','ZOHO_CONNECTED','ZOHO_DISCONNECTED',
  'BIN_RESTORED','BIN_PURGED','PERIOD_CLOSED','PERIOD_REOPENED','MONTHLY_EXPORT','BOOKING_UNLOCKED','BOOKING_RELOCKED']));
