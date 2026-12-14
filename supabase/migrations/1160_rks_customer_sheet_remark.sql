-- 1160 RKS final decisions (Siddharth, 14 Dec), Customer sheet: "The Customer sheet gets a Remarks column, typed on the sheet and
-- carried into the Excel and PDF, placed at the very end after Status."
-- A separate column from ff_shipments.remark (that one is the DSR's internal remark, "dsr is for us"); this one is what the customer reads.
-- Same row, so the existing ff_shipments row-level security and the History triggers cover it. No money. Safe to run twice.
-- Before this runs, the Customer sheet keeps remarks in the browser and says so on the page.

alter table public.ff_shipments add column if not exists customer_sheet_remark text;
comment on column public.ff_shipments.customer_sheet_remark is 'Customer-facing remark typed on the Customer sheet (RKS final decisions, 14 Dec 2026).';
