-- 0830 (13 Dec, change #164, URGENT data leak): each company's staff see only their own parties. NOT APPLIED by DEV 25 until Ameya says yes.
-- Found: RKS staff could read all 236 Kinetic Line parties (credit limit, sales person and the rest) because the policy "shared master readable" on
--   parties, party_authorized_persons and party_branches only asked "is this person a member of any company, and may they read masters" - it never looked at the row's company.
--   (Measured on live as the RKS staff test login: 267 RKS + 236 Kinetic parties visible.)
-- Fix: those three "shared" read policies are dropped. Each table already has its own-company rule ("staff read <table>": tenant_id = the person's company AND the same master-read check),
--   so a person still reads their own company's rows exactly as before and nothing else. The customer portal keeps its own policy (portal reads its own party).
-- vendors: the read rule is narrowed to the person's own company, and the write rule gets the same company check (it had none).
-- Looked at and left as they are (company-wide directories with no customer data: ports, vessels, container types, ICDs, CFS, CHAs, depots, surveyors, HS codes, currencies): the same hole exists there only as read
--   access to another company's directory rows; say if you want those closed too.
drop policy if exists "shared master readable" on public.parties;
drop policy if exists "shared master readable" on public.party_authorized_persons;
drop policy if exists "shared master readable" on public.party_branches;

alter policy "shared master readable" on public.vendors using (tenant_id = (select public.auth_tenant_id()) and (select public.is_member_of_any()));
alter policy "write vendors" on public.vendors using (tenant_id = (select public.auth_tenant_id()) and (select public.master_w('vendors')));
