# Going back after a bad release (kr/027)

## The website: by itself
After every push to `main` GitHub runs **After a release** (`.github/workflows/after-release.yml`):
1. It waits, 15 minutes at most, until the website serves that commit.
2. It opens the sign-in page, the portal and the privacy page in a real browser and asks for every file of the release. It does not sign in, so a fault behind the login is not seen here.
3. If something is wrong it looks again after 45 seconds. Wrong twice: the website goes back to the last release that passed this check, and the two owners get a mail.
4. After going back, Vercel no longer switches to new releases by itself. This job switches the next release on.

It serves all three companies: they are one website.

### Settings, once, by the owner of the repository (GitHub, Settings, Secrets and variables, Actions)
| Name | What |
|---|---|
| `VERCEL_TOKEN` | made in Vercel, Account settings, Tokens; for this team only |
| `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID` | Vercel, the project's and the team's Settings, General |
| `RESEND_API_KEY`, `ALERT_MAIL_FROM`, `ALERT_MAIL_TO` | the mail service; two addresses with a comma |

Without the Vercel settings it only looks and says what is wrong. Without the mail settings only GitHub's own mail goes, to the person who pushed.
The first run that passes is the first release it can go back to.

By hand: Vercel, Deployments, the release before, Instant Rollback. Only looking: `SHA=<commit> node scripts/after-release.mjs --look`.

## The database: never by itself
`scripts/release-sql.mjs` runs the numbered files: `plan` checks them, `run` runs them one by one and stops at the first error, `undo` takes one back and always waits for a person who types the words.
A file is run only if its md5 is the one in `docs/release/sql-md5.txt` (written after its last test), its undo is there and it has not been run before.
Where files are run through the Supabase connection instead, `plan` comes first and the same order and stops hold.

When the website goes back, the database files of that release stay: files only add, so the older website works with them. Taking one back is a separate decision.
