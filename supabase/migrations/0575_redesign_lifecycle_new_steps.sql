-- 0575 (RKS redesign, T4): add the spec's missing import and export lifecycle steps (applied live 11 Dec after Ameya's "Yes, add steps").
-- Nothing removed. Export 22 -> 30 steps, Import 27 -> 34 steps, for Sea FCL and Sea LCL.
insert into lifecycle_steps (tenant_id, direction, seq, name, active, is_closing, mode, owner_role, code, kind, optional)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430', v.dir, v.seq, v.name, true, false, m.mode, null, v.code, 'tick', v.opt
from (values
 ('Export',6,'Enquiry from shipper','exp_enquiry',false),('Export',8,'Quote shared','exp_quote',false),('Export',15,'Rates set: sell, buy, rebate (Admin approves)','exp_rates_set',false),
 ('Export',75,'SI confirmed with line (optional)','exp_si_confirmed',true),('Export',95,'SI checked against HBL draft','exp_si_check',false),('Export',135,'ETA at destination confirmed','exp_eta_confirmed',false),
 ('Export',195,'Draft pushed to Zoho Books','exp_zoho_draft',false),('Export',205,'Agent SOA for the month','exp_agent_soa',false),
 ('Import',6,'Enquiry from customer','imp_enquiry',false),('Import',8,'Quote shared','imp_quote',false),('Import',12,'Rates set: sell, buy, rebate (Admin approves)','imp_rates_set',false),
 ('Import',45,'SI checked against HBL draft','imp_si_check',false),('Import',85,'Document checklist complete','imp_doc_checklist',false),('Import',225,'Draft pushed to Zoho Books','imp_zoho_draft',false),('Import',235,'Agent SOA for the month','imp_agent_soa',false)
) as v(dir, seq, name, code, opt)
cross join (values ('Sea FCL'),('Sea LCL')) as m(mode)
where not exists (select 1 from lifecycle_steps x where x.tenant_id='1aca8f16-a17c-4a99-96a9-a67302d0a430' and x.direction=v.dir and x.mode=m.mode and x.code=v.code);
