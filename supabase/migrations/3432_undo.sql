-- Undo 3432: the two counters did not exist before. A counter goes only while no note has been made in the ERP with that series since; otherwise it stays, because
-- taking it away would hand out a number a second time.
delete from public.document_sequences d where d.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and d.fy_code = 'ALL' and d.series in ('KLCN', 'KLDN')
   and not exists (select 1 from public.invoices i where i.tenant_id = d.tenant_id and i.series = d.series and i.made_in_erp);
