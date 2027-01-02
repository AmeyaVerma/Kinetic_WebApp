-- 0239: on Ameya's yes (7 Dec), the 11 goods/retail items left active by the cleaned master (0230) are set inactive,
-- so the sales and purchase item pickers stop offering them. Never deleted: invoice lines that used them keep their reference.
do $$
declare n int;
begin
  update public.invoice_items set active = false, updated_at = now()
   where active and item_code in ('ITM-0035', 'ITM-0051', 'ITM-0095', 'ITM-0106', 'ITM-0108', 'ITM-0152', 'ITM-0173', 'ITM-0238', 'ITM-0239', 'ITM-0275', 'ITM-0332');
  get diagnostics n = row_count;
  if n <> 11 then raise exception 'Expected 11 items to deactivate, got %', n; end if;
end $$;
