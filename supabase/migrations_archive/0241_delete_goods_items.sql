-- 0241: Ameya (7 Dec): "delete and remove them". Hard-deletes the 11 goods items deactivated by 0239.
-- Checked on live before writing: none is used by invoice_lines, booking_charges, ff_rate_lines, soa_agreement_rates,
-- vendor_bill_lines, rate_cards, soa_lines or agent_charge_history. The block re-checks at apply time and stops if any
-- item has been used since, or if the count is not 11. Cannot be undone.
do $$
declare v_ids uuid[]; n int;
begin
  select array_agg(id) into v_ids from public.invoice_items
   where item_code in ('ITM-0035', 'ITM-0051', 'ITM-0095', 'ITM-0106', 'ITM-0108', 'ITM-0152', 'ITM-0173', 'ITM-0238', 'ITM-0239', 'ITM-0275', 'ITM-0332')
     and not active;
  if coalesce(array_length(v_ids, 1), 0) <> 11 then raise exception 'Expected 11 inactive items, found %', coalesce(array_length(v_ids, 1), 0); end if;
  if exists (select 1 from public.invoice_lines where item_id = any (v_ids))
     or exists (select 1 from public.booking_charges where item_id = any (v_ids) or charge_code_id = any (select unnest(v_ids)::text))
     or exists (select 1 from public.ff_rate_lines where item_id = any (v_ids))
     or exists (select 1 from public.soa_agreement_rates where item_id = any (v_ids))
     or exists (select 1 from public.vendor_bill_lines where item_id = any (v_ids)) then
    raise exception 'One of the items is now used; nothing deleted.';
  end if;
  delete from public.invoice_items where id = any (v_ids);
  get diagnostics n = row_count;
  if n <> 11 then raise exception 'Expected to delete 11 items, deleted %', n; end if;
end $$;
