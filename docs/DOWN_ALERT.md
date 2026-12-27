# Alert when the ERP is down

The ERP cannot report its own fall, so the watcher has to stand outside it. This page says what is ready and what is still to be chosen. **No account is opened and no service is connected.**

## What is ready
- `erp_alive()` (SQL 3632): one public answer from the database, `{"ok": true, "time": "2026-12-26 09:30"}`. It gives nothing else, takes nothing and changes nothing. `ok` is false when none of the timed jobs succeeded in the last 30 minutes. From SQL 4009 (kr/026) it is also false when a job or server function fails or stands still, and then `failing` names it (names only).
- Settings, System health (Admin): every job, its last good run and the failures of the last 24 hours, checked every 5 minutes.
- The server function `health-mail` mails new trouble once, and once more when it works again. It mails nothing until its settings are in Supabase (Edge Functions, Secrets): `HEALTH_MAIL_TO` (two addresses, with a comma), `REPORT_MAIL_FROM`, `RESEND_API_KEY`. If the timed jobs themselves stop, no mail can go: only an outside watcher sees that.
- `/version.json` on the website: it answers when the website stands.

## What the watcher asks
1. The website: `GET https://<website address>/version.json`, expected 200.
2. The database: `POST https://<project>.supabase.co/rest/v1/rpc/erp_alive` with the public key the website itself uses (`apikey` header) and the body `{}`. Expected 200 and the text `"ok" : true` or `"ok": true`.

Two failures one after the other before an alert, and a message when it is back.

## Options (prices to be checked before anything is opened)
| Option | How often | Phone | Remark |
|---|---|---|---|
| A. Free plan of an outside watching service with its own app | about every 5 minutes | rings through its app | proposed |
| B. A timed GitHub job | starts late, sometimes by hours | mail only | not enough by itself |
| C. Paid plan of such a service | every minute | app and phone call | if minutes count |

## After the choice
1. Open the account, add the two checks above, add the phones of the two people who get the alert.
2. One planned test: point one check at a wrong address for ten minutes. Both phones have to ring, and get the message when it is right again.
