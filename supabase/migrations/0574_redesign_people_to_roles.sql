-- 0574 (RKS redesign, T4): put people into the new roles (applied live 11 Dec after Ameya's "Yes, roles only").
-- Admins -> Admin in each company; staff mapped by login as in Kinetic_Docs\RKS_10Dec_Pack\REDESIGN_ROLES_DRYRUN.md. Nobody's access changes until the switch.
insert into user_roles (user_id, company_id, role_id)
select m.user_id, m.tenant_id, r.id from memberships m join profiles p on p.id=m.user_id join roles r on r.company_id=m.tenant_id
where (m.role='admin' and r.is_admin)
 or (m.role='staff' and r.name = case p.email
   when 'doc@kintlog.com' then 'Documentation' when 'mnr@kintlog.com' then 'Ops / MNR' when 'accounts@kintlog.com' then 'Accounts'
   when 'test-documentation@kinetic-test.example' then 'Documentation' when 'test-finance@kinetic-test.example' then 'Accounts' when 'test-hr@kinetic-test.example' then 'HR'
   when 'test-mnr@kinetic-test.example' then 'MNR / Operations' when 'test-ops@kinetic-test.example' then 'MNR / Operations' when 'test-sales@kinetic-test.example' then 'Sales'
   when 'fx-accounts@fedrex-test.example' then 'Accounts' when 'fx-documentation@fedrex-test.example' then 'Documentation' when 'fx-operations@fedrex-test.example' then 'Operations' end)
on conflict do nothing;
