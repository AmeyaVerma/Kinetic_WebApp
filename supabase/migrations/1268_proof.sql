-- Proof for 1268: RKS has 14 term lines (10 numbered + 4 bank points), the account line is the placeholder, and
-- Kinetic / Fedrex terms are as before (Kinetic 7 terms, Fedrex none).
select t.name, cardinality(cs.invoice_terms) as lines,
       (select count(*) from unnest(cs.invoice_terms) x where x not like '○ %') as numbered,
       cs.invoice_terms @> array['○ ACCOUNT NUMBER : **{bank_account}**']::text[] as account_from_settings,
       cs.bank_account is not null as settings_has_account
from public.company_settings cs join public.tenants t on t.id = cs.tenant_id order by t.name;
