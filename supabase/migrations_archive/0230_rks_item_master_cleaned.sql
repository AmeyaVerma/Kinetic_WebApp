-- 0230 (RKS): the cleaned item master (Kinetic_Docs\Invoice_Items_Master_CLEANED.xlsx, 365 kept items, 94 removed). NOT APPLIED until Ameya says yes.
-- invoice_items holds one list for both companies (no tenant column); the sheet's "company" column reads "To confirm" and is taken as RKS.
-- Dry run against the live table: all 365 kept items match on the Zoho item id, 0 are missing (nothing to insert), 12 differ, 353 are already identical.
-- The dry run matched on the Zoho item id; the statements below use item_code, the same rows one to one. Each step checks its row count and stops the whole migration if it is not the expected one.

-- 1. what an item is used for: a Logistics charge, or an Overhead (bought only, never on a sales invoice; applies_to stays 'Purchase' so the sales picker never offers it)
alter table public.invoice_items add column if not exists usage text;

-- 2. 12 rows differ from the sheet: 5 names (HTML codes such as &#8217; stored as text become the real character) and 7 items moved from the goods list to logistics charges
do $$
declare n int;
begin
  with src(code, new_name, new_group, new_notes) as (values
  ($q$ITM-0217$q$, $q$MISC ­ DUE CARRIERS$q$, $q$Service / logistics charge$q$, null),
  ($q$ITM-0289$q$, $q$SECURITY CHARGE ­ X RAY$q$, $q$Service / logistics charge$q$, null),
  ($q$ITM-0318$q$, $q$THC CHARGES 20’ (GST)$q$, $q$Service / logistics charge$q$, null),
  ($q$ITM-0319$q$, $q$THC CHARGES 40’ (GST)$q$, $q$Service / logistics charge$q$, null),
  ($q$ITM-0326$q$, $q$Toll Charges 20’ (GST)$q$, $q$Service / logistics charge$q$, null),
  ($q$ITM-0381$q$, $q$CONTAINER BOLT SEAL$q$, $q$Service / logistics charge$q$, $q$Retail or office item; confirm it belongs in the logistics master. Moved from goods list: this is a logistics charge.$q$),
  ($q$ITM-0382$q$, $q$CONTAINER MONITERING CHARGES$q$, $q$Service / logistics charge$q$, $q$Retail or office item; confirm it belongs in the logistics master. Similar name to other items; check if they should be merged. Moved from goods list: this is a logistics charge.$q$),
  ($q$ITM-0389$q$, $q$Container Damage Coverage Scheme (damage coverage up to Rs 25,000/-)D$q$, $q$Service / logistics charge$q$, $q$Retail or office item; confirm it belongs in the logistics master. Moved from goods list: this is a logistics charge.$q$),
  ($q$ITM-0424$q$, $q$OCEAN FREIGHT$q$, $q$Service / logistics charge$q$, $q$Retail or office item; confirm it belongs in the logistics master. Similar name to other items; check if they should be merged. Zoho had 18%, set to 5% by your rule; accountant to confirm. Moved from goods list: this is a logistics charge.$q$),
  ($q$ITM-0431$q$, $q$Port shifting charges$q$, $q$Service / logistics charge$q$, $q$Retail or office item; confirm it belongs in the logistics master. Moved from goods list: this is a logistics charge.$q$),
  ($q$ITM-0432$q$, $q$REFFER MONITORING CHARGES$q$, $q$Service / logistics charge$q$, $q$Retail or office item; confirm it belongs in the logistics master. Similar name to other items; check if they should be merged. Moved from goods list: this is a logistics charge.$q$),
  ($q$ITM-0437$q$, $q$SEAWAY BL CHARGES$q$, $q$Service / logistics charge$q$, $q$Retail or office item; confirm it belongs in the logistics master. Similar name to other items; check if they should be merged. Moved from goods list: this is a logistics charge.$q$)
  )
  update public.invoice_items i set name = s.new_name, item_group = s.new_group, review_notes = s.new_notes, updated_at = now()
    from src s where i.item_code = s.code;
  get diagnostics n = row_count;
  if n <> 12 then raise exception 'Expected 12 item rows to update, got %', n; end if;
end $$;

-- 3. usage: every kept item is a Logistics charge, except the 12 Overhead items
update public.invoice_items set usage = 'Logistics charge' where usage is null and item_code not in ('ITM-0359', 'ITM-0360', 'ITM-0361', 'ITM-0362', 'ITM-0363', 'ITM-0364', 'ITM-0365', 'ITM-0366',
  'ITM-0367', 'ITM-0368', 'ITM-0369', 'ITM-0370', 'ITM-0371', 'ITM-0372', 'ITM-0373', 'ITM-0374',
  'ITM-0375', 'ITM-0376', 'ITM-0377', 'ITM-0378', 'ITM-0379', 'ITM-0380', 'ITM-0383', 'ITM-0384',
  'ITM-0385', 'ITM-0386', 'ITM-0387', 'ITM-0388', 'ITM-0390', 'ITM-0391', 'ITM-0392', 'ITM-0393',
  'ITM-0394', 'ITM-0395', 'ITM-0396', 'ITM-0397', 'ITM-0398', 'ITM-0399', 'ITM-0400', 'ITM-0401',
  'ITM-0402', 'ITM-0403', 'ITM-0404', 'ITM-0405', 'ITM-0406', 'ITM-0407', 'ITM-0408', 'ITM-0409',
  'ITM-0410', 'ITM-0411', 'ITM-0412', 'ITM-0413', 'ITM-0414', 'ITM-0415', 'ITM-0416', 'ITM-0417',
  'ITM-0418', 'ITM-0419', 'ITM-0420', 'ITM-0421', 'ITM-0422', 'ITM-0423', 'ITM-0425', 'ITM-0426',
  'ITM-0427', 'ITM-0428', 'ITM-0429', 'ITM-0430', 'ITM-0433', 'ITM-0434', 'ITM-0435', 'ITM-0436',
  'ITM-0438', 'ITM-0439', 'ITM-0440', 'ITM-0441', 'ITM-0442', 'ITM-0443', 'ITM-0444', 'ITM-0445',
  'ITM-0446', 'ITM-0447', 'ITM-0448', 'ITM-0449', 'ITM-0450', 'ITM-0451', 'ITM-0452', 'ITM-0453',
  'ITM-0454', 'ITM-0455', 'ITM-0456', 'ITM-0457', 'ITM-0458', 'ITM-0459');
do $$
declare n int;
begin
  update public.invoice_items set usage = 'Overhead (purchase only, never on a sales invoice)', applies_to = 'Purchase', updated_at = now()
   where item_code in ('ITM-0001', 'ITM-0032', 'ITM-0081', 'ITM-0190', 'ITM-0195', 'ITM-0218', 'ITM-0224', 'ITM-0257',
  'ITM-0295', 'ITM-0307', 'ITM-0324', 'ITM-0350');
  get diagnostics n = row_count;
  if n <> 12 then raise exception 'Expected 12 Overhead items, got %', n; end if;
end $$;

-- 4. the 94 removed items are set inactive, never deleted (invoice lines that used them keep their reference)
do $$
declare n int;
begin
  update public.invoice_items set active = false, usage = null, updated_at = now()
   where active and item_code in ('ITM-0359', 'ITM-0360', 'ITM-0361', 'ITM-0362', 'ITM-0363', 'ITM-0364', 'ITM-0365', 'ITM-0366',
  'ITM-0367', 'ITM-0368', 'ITM-0369', 'ITM-0370', 'ITM-0371', 'ITM-0372', 'ITM-0373', 'ITM-0374',
  'ITM-0375', 'ITM-0376', 'ITM-0377', 'ITM-0378', 'ITM-0379', 'ITM-0380', 'ITM-0383', 'ITM-0384',
  'ITM-0385', 'ITM-0386', 'ITM-0387', 'ITM-0388', 'ITM-0390', 'ITM-0391', 'ITM-0392', 'ITM-0393',
  'ITM-0394', 'ITM-0395', 'ITM-0396', 'ITM-0397', 'ITM-0398', 'ITM-0399', 'ITM-0400', 'ITM-0401',
  'ITM-0402', 'ITM-0403', 'ITM-0404', 'ITM-0405', 'ITM-0406', 'ITM-0407', 'ITM-0408', 'ITM-0409',
  'ITM-0410', 'ITM-0411', 'ITM-0412', 'ITM-0413', 'ITM-0414', 'ITM-0415', 'ITM-0416', 'ITM-0417',
  'ITM-0418', 'ITM-0419', 'ITM-0420', 'ITM-0421', 'ITM-0422', 'ITM-0423', 'ITM-0425', 'ITM-0426',
  'ITM-0427', 'ITM-0428', 'ITM-0429', 'ITM-0430', 'ITM-0433', 'ITM-0434', 'ITM-0435', 'ITM-0436',
  'ITM-0438', 'ITM-0439', 'ITM-0440', 'ITM-0441', 'ITM-0442', 'ITM-0443', 'ITM-0444', 'ITM-0445',
  'ITM-0446', 'ITM-0447', 'ITM-0448', 'ITM-0449', 'ITM-0450', 'ITM-0451', 'ITM-0452', 'ITM-0453',
  'ITM-0454', 'ITM-0455', 'ITM-0456', 'ITM-0457', 'ITM-0458', 'ITM-0459');
  get diagnostics n = row_count;
  if n <> 94 then raise exception 'Expected 94 items to deactivate, got %', n; end if;
end $$;
