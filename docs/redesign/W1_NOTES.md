# W1 notes: two-step for Admins (Wave 2)

Built on T1's branch (claude/project-thread-4bevsv at baa0cfc).

## Done
- `src/lib/mfa.ts`: `twoStepState()` (ok / verify / setup / error from the Supabase assurance level, so "this session" = this sign-in), `roleNeedsTwoStepForMoney()` (Admin), `TWO_STEP_SETUP_PATH` (/settings?tab=security).
- `src/components/auth/MfaGate.tsx`: `AdminTwoStepGate` (page and card forms) and `TwoStepAdminWarning`. The old whole-app `MfaGate` is unchanged; its code box is reused.
  - Admin with the code entered this session: page opens as before. Admin with two-step set up but no code yet: code box (backup code works too). No two-step set up: "Set up two-step to open this page" with a link to Settings > Security. A failed check keeps the page shut with Try again.
  - Other roles pass straight through (Guard, ticks and the server decide their access, as before).
- Gated pages: SOA (list, statement, statement booking, SOA month), Rate cards, Invoicing (/accounts, incl. Zoho sync and exchange rates tabs), Payables, Receivables ageing, Users and Roles (/admin/users, /people/:id).
- Gated inside pages: booking Rates and Invoicing tabs (RKS/FF booking page, Kinetic NVOCC booking page); report tabs Gross profit, Receivables ageing, Overdue invoices, Collections (Zoho), Kinetic profit/SOA reports, Payables; RKS Home money cards; Kinetic Home Money at risk; Settings > Integrations Zoho connection.
- Settings: new Security tab (two-step, password, devices moved there from Profile). Warning card at the top of Settings for Admins when two-step is off for them (checked live) or for other active Admins (from profiles.mfa_enabled), with links to set up and to Users and Roles.
- No Login layout or animation change. No Supabase use. `npm run build` passes.

## Not done
- Booking Overview's invoice list (with amounts) is not gated; it is T3's screen. Same for Agents pages (21–22) and Approvals' Money tab.
- Until 0640 is applied, the gate is in the browser only.

## DB requests
- `0640_w1_admin_two_step_for_money.sql`: the server side of the same rule (restrictive RLS on money tables, and on Users and Roles writes, for Admins not at aal2). **Not to be applied tonight** (Ameya, 11 Dec): it locks every Admin out of money until they set up two-step. Security definer functions are not covered yet (listed in the file).

## Questions
- Spec screen 28 lists no Security tab; Ameya's W1 message asks for a link to Settings > Security, so the tab was added. OK?
- Other Admins' status comes from profiles.mfa_enabled, which is set when that person opens the two-step section. It can be out of date for someone who never opened it.
