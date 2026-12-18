-- 1284 (17 Dec 2026, Ameya): RKS invoice terms replaced by the 10 terms in Ameya's "TERMS & CONDITIONS" image, word for word
-- (his spellings and capitals kept, e.g. "Benificiary NAME"), with the bank details as points under term 4.
-- How the PDF reads them (src/lib/pdf/termsText.ts): a term starting with "○ " is a sub-point with no number; **text** prints bold.
-- The account number is written as {bank_account} and prints the number held in Settings > Invoice identity (checked equal to
-- the number in Ameya's image on 17 Dec), so the number is never stored in this public repository.
-- Because the terms now carry the bank lines, the RKS format (RksDocument) prints them as given, numbered 1-10 as in his image,
-- leaves off its separate "Bank details for remittance" box and heads the block "TERMS & CONDITIONS:". Needs the code from
-- branch claude/project-thread-gznbqm on main first (main's own filter would drop terms 1-4 and the bank lines). RKS only; Kinetic and Fedrex terms untouched. Undo: 1284_undo.sql.
update public.company_settings
set invoice_terms = array[
  'GSTN : 27AAOCR7670N1ZE',
  'PAN : AAOCR7670N',
  'CIN : U52292MH2025PTC451016',
  'BANK DETAILS',
  '○ Benificiary NAME : **RKS GLOBAL LOGISTICS PRIVATE LIMITED**',
  '○ BANK NAME : **ICICI BANK**',
  '○ ACCOUNT NUMBER : **{bank_account}**',
  '○ IFSC/RTGS : **ICIC0004807**',
  'PAYMENT SHOULD BE IMMEDIATE OR AS OTHERWISE SPECIFICALLY AGREED',
  'PAYMENT SHOULD BE MADE BY DD/PO/CHEQUE/TT IN FAVOUR OF " **RKS GLOBAL LOGISTICS PRIVATE LIMITED** ". IF CHEQUE IS DISHONOURED FOR ANY REASON WHATSOEVER, THE CUSTOMER SHALL MAKE THE PAYMENT IMMEDIATELY ALONG WITH BANK CHARGES',
  'IF INVOICE IS NOT PAID WITHIN PAYMENT TERMS, AN INTEREST @18% P.A. WILL BE CHARGED FROM DATE OF INVOICE',
  'SUBJECT TO MUMBAI JURISDICTION',
  'THIS IS COMPUTER GENERATED INVOICE, DOES NOT REQUIRE SIGNATURE.',
  'DAMAGE COVERAGE SCHEME IS OPTIONAL FOR DOCK DESTUFF BOXES.'
]::text[],
    updated_at = now()
where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430';  -- RKS Global Logistics
