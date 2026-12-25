-- Undo 1985: redeploy the old work.ts (debit = out) first, then turn every saved line round again.
update public.zoho_bank_txns set direction = case direction when 'in' then 'out' else 'in' end, changed_at = now();
