-- Undo 3526: the stand-in it filled is empty again (one chosen by a person since then stays), and nobody is away.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
update public.rks_invoice_approval_rules k set stand_in = null, third_away = false, third_away_until = null
  from public.rks_invoice_approval_rules r where public.kl_tenant(k.tenant_id) and public.is_rks_tenant(r.tenant_id) and k.stand_in = r.stand_in;
delete from public._functions_before where migration = 3526 and signature = '(done)';
