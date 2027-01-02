-- (applied) Ameya, 29 Nov 2026: KYC is switched OFF for now. One company setting, Admin only, default OFF. While it is off a new member is Active at once with the role's default ticks.
-- The KYC tables and functions stay as built. Add member: an Admin invites by email (the edge function invite-member sends the invite; the person sets their own password).
alter table public.company_settings add column if not exists require_employee_kyc boolean not null default false;
-- functions applied: require_employee_kyc(), set_require_employee_kyc(boolean) (Admin only), table member_adds (audit of every add, Admin read),
-- member_add_precheck(email, role) (Admin only; refuses an email that is already a member, a bad role, a bad email),
-- member_add_finish(actor, tenant, user, name, email, role, invited) (service role only: profile Active or Pending KYC when the setting is on, membership, member_adds row).
-- The full text is in the applied migration "rks_phase2_kyc_setting_and_add_member".
