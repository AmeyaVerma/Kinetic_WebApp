# Company animations only after a company is picked (18 Dec)

Sidd's ask: "why does the kinetic animation show when we go to shippingdesk.in and login it should show only after we login to kinetic"

Cause: the loading screen before the shell (BootLoading in App.tsx, via browserLoadingKind in src/lib/loadingBrand.ts)
fell back to the company last opened on this browser (localStorage sd.companyName). Anyone who had used Kinetic once
saw the Kinetic logo reveal on shippingdesk.in while signing in and loading companies, before choosing a company.

Change:
- src/lib/loadingBrand.ts: the loading screen wears a company's look only when that company is open, the address is the
  company's own (kinetic.shippingdesk.in, rks., fedrex.), or the company was already opened in this tab since sign-in
  (sessionStorage sd.openCompanyName, so a refresh inside Kinetic still shows Kinetic). Otherwise the plain loader.
- src/components/layout/Layout.tsx: writes sd.openCompanyName when a company is open (localStorage sd.companyName is still written, nothing reads it for the loader now).
- src/store/useAuthStore.ts: sign-out and session end clear sd.openCompanyName.
- src/components/ui/StartScreen.tsx: Fedrex no longer shows the RKS start screen (it has none of its own).
- The company intro (CompanyIntro) and the start screen already render only inside the shell, which needs an active company. Animations themselves unchanged.
- tests/kinetic/shell.test.mjs updated (node tests/kinetic/shell.run.mjs: 14 passed). No SQL.

PUSHED 2026-12-18T03:34Z: to main and claude/project-thread-g421q5 (no SQL).
