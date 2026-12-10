-- 0550 (RKS audit G2): six more document slots: booking request mail, insurance certificate, certificate of origin, phytosanitary / fumigation certificate, letter of credit, CRO file.
-- WRITTEN AND PROVED, NOT APPLIED to live. Existing rows are untouched; the list only grows.
alter table public.ff_doc_files drop constraint if exists ff_doc_files_slot_check;
alter table public.ff_doc_files add constraint ff_doc_files_slot_check check (slot in
 ('MBL','HBL','VGM','CLP','SHIPPING_BILL','DO','CAN','FREIGHT_CERT','OFFLOADING_LETTER','CI_PL','SI','MSDS','AWB','HBL_DRAFT','DO_REQUEST','JOB_ORDER','MBL_DRAFT','LEO','BOOKING_COPY','PRE_ALERT',
  'LINE_FREIGHT_INV','LINE_LOCAL_INV','CUST_FREIGHT_INV','CUST_LOCAL_INV','PAYMENT_PROOF',
  'BOOKING_REQUEST_MAIL','INSURANCE_CERT','COO','PHYTO_CERT','LC','CRO_FILE'));
