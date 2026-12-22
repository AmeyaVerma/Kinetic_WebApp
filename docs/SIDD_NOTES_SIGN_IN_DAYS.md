# How long a sign-in lasts (22 Dec 2026)

Siddharth: "staff should be signed out after 15 days, admins after 30 days thats it". RKS, Kinetic and Fedrex share one sign-in, so all three.
SQL 2680, with undo and proof.

## The rule
- **30 days:** Admin in every company they belong to. **15 days:** all other staff, an Admin who is staff in another company included.
- Counted from typing the password. Using the app does not extend it. A change of role counts at once.
- No idle sign-out for them any more. The 30 and 15 minute warnings now count down to the end of the days; the button only closes the warning.
- Still ends at once by hand, by Log out everywhere, and on other devices after a password change. An open page notices within about 10 minutes.
- **Customers and agents** are not in his rule: they keep the 8-hour idle sign-out.

## How
- `sign_in_end()` gives the seconds left, from the session's own start and the person's roles. `useIdleSignOut` signs out on time.
- `end_old_sign_ins()`, every 15 minutes (cron `end-old-sign-ins`), deletes sessions past their end, so the server holds the rule, not only the app.
  A token already given out lasts up to an hour more.
- If the function is missing (before 2680, or after its undo) the app uses the 8-hour idle rule by itself.
- Log out now ends this device's sign-in only. It used to end the person's sign-ins on every device, which would have cut the days short.

## Also changed
- "Stay signed in (7 days)" is gone from the sign-in page: it never ended anything, and there is nothing to choose now.
- Settings > Your devices shows when each device's sign-in ends. The email code (off) remembers a device until then.
- Before this, the only thing that ended a sign-in was the 8-hour rule on a page left open.
- `login_email_otp` (off) asks for a code every 12 hours whatever the device. Look at that before switching it on.

Tests: `npm run test:signin` (the second half needs a local Postgres).
