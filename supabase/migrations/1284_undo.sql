-- Undo 1284: puts back the 7 RKS invoice terms that were in Settings before 17 Dec 2026 (unchanged since Oct 29).
update public.company_settings
set invoice_terms = array[
  'Payment should be immediate or as otherwise specifically agreed.',
  'Payment should be made by DD/PO/Cheque/TT in favour of "{company}". If a cheque is dishonoured for any reason whatsoever, the customer shall make the payment immediately along with bank charges.',
  'If the invoice is not paid within payment terms, interest @18% p.a. will be charged from the date of invoice.',
  'Documents and Delivery Order are released only after payment, unless approved by management.',
  'Damage coverage scheme is optional for dock destuff boxes.',
  'Subject to Mumbai jurisdiction.',
  'This is a computer-generated invoice and does not require a signature.'
]::text[],
    updated_at = now()
where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430';
