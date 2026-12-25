-- 3432 DATA (decision 4 of 25 Dec 2026). KINETIC only (346b813c-572d-487a-ba55-e800f04753fd). The next credit note and the next debit note were refused, because their
-- counters were never started while notes brought in from before already carry the numbers: the ERP tried KLCN2627000001 and KLDN2627000001 again.
-- Two counters are set to the highest number already used, under the names save_invoice reads: the company's own series (company_settings, else KLCN and KLDN) with
-- fy_code 'ALL', because Kinetic's invoice counters run on from one financial year to the next.
--   KLCN / ALL: no row -> 8 on the copy of 25 Dec (KLCN2627000001 to 008), so the next is KLCN2627000009
--   KLDN / ALL: no row -> 2 on the copy of 25 Dec (KLDN2627000001 and 002), so the next is KLDN2627000003
-- The highest number is read at the moment this runs. A counter already that high or higher is left alone, so running it twice changes nothing. No note changes.
do $x$
declare c constant uuid := '346b813c-572d-487a-ba55-e800f04753fd'; r record; v_top int;
begin
  for r in select x.series from (select unnest(array[coalesce((select nullif(credit_note_series, '') from public.company_settings where tenant_id = c limit 1), 'KLCN'),
                                                     coalesce((select nullif(debit_note_series, '') from public.company_settings where tenant_id = c limit 1), 'KLDN')]) as series) x loop
    -- deleted and cancelled notes count too: a number is never used twice
    select max(greatest(coalesce(i.seq, 0), coalesce(substring(i.invoice_no from '^[A-Za-z]+[0-9]{4}([0-9]{6})$')::int, 0))) into v_top
      from public.invoices i where i.tenant_id = c and (upper(i.series) = upper(r.series) or i.invoice_no ~* ('^' || r.series || '[0-9]{10}$'));
    if coalesce(v_top, 0) > 0 then
      insert into public.document_sequences as d (tenant_id, series, fy_code, last_value) values (c, r.series, 'ALL', v_top)
      on conflict (tenant_id, series, fy_code) do update set last_value = excluded.last_value where d.last_value < excluded.last_value;
    end if;
  end loop;
end $x$;
