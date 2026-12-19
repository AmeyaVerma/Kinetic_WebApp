-- 1985 (19 Dec, Ameya: "the bank statement is wrong in outgoing and incoming, please fix this").
-- The zoho-bank-feed function read Zoho's debit_or_credit the wrong way round: for a bank account a debit is money IN
-- (a customer pays us) and a credit is money OUT. The function is fixed in work.ts and redeployed first; this then turns
-- round every line saved before that deploy. Lines the fixed function has already rewritten (changed_at at or after the
-- deploy) are left alone. Balances (zoho_bank_accounts) were always right and are not touched. Nothing is written to Zoho.
-- Applied on live 19 Dec 2026 at 4:46pm IST, right after the fixed function (version 2) was deployed at 11:16:15 UTC; 57 lines turned round.
begin;
update public.zoho_bank_txns
   set direction = case direction when 'in' then 'out' else 'in' end,
       changed_at = now()
 where changed_at < '2026-12-19 11:16:15.691+00'::timestamptz;
commit;
