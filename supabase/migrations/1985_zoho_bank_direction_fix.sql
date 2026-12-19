-- 1985 (19 Dec, Ameya: "the bank statement is wrong in outgoing and incoming, please fix this").
-- The zoho-bank-feed function read Zoho's debit_or_credit the wrong way round: for a bank account a debit is money IN
-- (a customer pays us) and a credit is money OUT. The function is fixed in work.ts and redeployed first; this then turns
-- round every line saved before that deploy. Lines the fixed function has already rewritten (changed_at at or after the
-- deploy) are left alone. Balances (zoho_bank_accounts) were always right and are not touched. Nothing is written to Zoho.
-- Set the cutoff to the deploy time of the fixed function before running.
begin;
update public.zoho_bank_txns
   set direction = case direction when 'in' then 'out' else 'in' end,
       changed_at = now()
 where changed_at < '__DEPLOYED_AT__'::timestamptz;
commit;
