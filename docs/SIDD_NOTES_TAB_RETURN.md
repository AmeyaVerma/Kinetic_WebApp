# Tab return keeps the page (18 Dec 2026)

PUSHED to main 33e0b95 (18 Dec 2026).

Siddharth: "if i leave the page and go on another tab for 10 seconds, and come back it reloads. Things like this shouldnt happen."

## Cause
1. Supabase (auth-js 2.110) announces `SIGNED_IN` again every time a tab is shown (`_onVisibilityChanged` -> `_recoverAndRefresh`).
   `useAuthStore` treated it as a new sign-in: new session object, profile re-read into a new object, company list re-read into a
   new array. Every screen whose effects depend on the user, the access keys or the company list re-ran its loads, showed its
   loading state and lost scroll, filters, open forms and typed input. It looked like a reload.
2. `useAccess` built a new key set on every tab return (it re-asks `my_access()` on visibility), so every effect listing `access`
   re-ran too (Lifecycle, Home cards, finance sections...).
3. With two ERP tabs on different companies, the company wall (`guardCompanyWall`) found the saved company moved and did a real
   `window.location.reload()`.

## Fix
- `onAuthStateChange`: same person already on screen -> the session object changes only when the token did; on `SIGNED_IN` the
  profile and companies are re-read quietly. `applyRow` and `loadCompanies` keep the old object when nothing changed.
- `useAccess`: keeps the same key set when the keys are the same. `useMaintenance`: keeps the same object when unchanged.
- Company wall: registered once when the auth store loads (runs before any screen's own tab-shown refresh), puts the saved company
  back with no reload, and `holdDataCalls` makes database, file and function calls wait (max 5 s) until that is done, so the next
  read is this tab's company. The 5-minute Warnings poll and the Kinetic booking status poll skip hidden tabs, so nothing on screen
  was read as the other company while the tab was hidden. Booking drafts already save only when something was typed.
- Test: `node tests/tabreturn/run.mjs` (fails on the old code: session, profile, company list replaced; read ran as the other company; reload).

Nothing in the database changed. No SQL.
