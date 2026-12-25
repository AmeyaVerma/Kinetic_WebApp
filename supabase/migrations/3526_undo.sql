-- Undo 3526: no stand-in at Kinetic, and nobody away.
update public.rks_invoice_approval_rules k set stand_in = null, third_away = false, third_away_until = null where public.kl_tenant(k.tenant_id);
