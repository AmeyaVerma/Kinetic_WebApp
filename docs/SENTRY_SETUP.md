# Sentry error tracking: how to switch it on

Sentry shows every error a user hits in ShippingDesk, with **which user id, role and company** it happened to,
**which page**, the **steps just before it**, a **masked screen replay** of the moments around it, and **timings of
slow pages and slow Supabase calls**. It sits next to the in-house error log (Users & Roles > Errors), which keeps working.

It is **off** until a Sentry key (DSN) is set in Vercel. With no key, the app builds and runs exactly as before, and
the Sentry code is not even downloaded.

## What the app sends, and what it never sends

Sent:
- The error, its stack trace and the browser and device.
- The user's **Supabase user id** (not the name, not the email), their **role**, the **active company** (RKS, Kinetic,
  Fedrex), whether they are an approver, and whether an Admin was using "preview as".
- The page path with ids replaced, e.g. `/freight/:id`.
- Supabase requests that were refused or failed, as `GET /rest/v1/<table> → 403` (no query string, no body).
  Supabase returns these quietly instead of throwing, so they are the likely cause of "a feature shows for a few
  seconds and then vanishes".
- Page load and navigation timings, long tasks, and how long each Supabase call took (10% of page loads by default).
- A **screen replay only when an error happens**: all text is masked, all inputs are masked, images and video are
  blocked. No request or response bodies are recorded.

Never sent (stripped in `src/lib/sentryScrub.ts`, checked by `node tests/sentry/scrub.test.mjs`):
- Names, emails, phone numbers, addresses, GSTIN/PAN/IEC, passwords, tokens, cookies, request headers (other than the
  browser name), request and response bodies, query strings (Supabase filters carry the searched values), console
  log arguments.
- Booking numbers and other long numbers (replaced by `[number]`), document references such as `RKS/DOR/2026-27/0001`
  and `CN2627-0001` (replaced by `[ref]`), id-like path segments (replaced by `:id`).

## Steps only Ameya can do

1. **Create a free Sentry account** at sentry.io (the free Developer plan is enough to start). When asked for a data
   region, pick the one you prefer (EU or US); nothing personal is sent either way.
2. **Create a project** and choose the platform **React** (the app is Vite + React, not Next.js). Name it e.g.
   `shippingdesk`. Skip the install wizard: the code is already in this branch.
3. **Copy the DSN**: Project Settings > Client Keys (DSN). It looks like `https://<key>@o<number>.ingest.sentry.io/<number>`.
   A DSN is meant to be public (it only allows sending events), but keep it in Vercel settings, not in the code.
4. **Add it in Vercel**: Project > Settings > Environment Variables, for **Production** (and **Preview** if you want
   preview deployments tracked too):
   - `VITE_SENTRY_DSN` = the DSN
5. **Redeploy** (Vite bakes these values in at build time, so a new deployment is needed after adding them).
6. **Check it works**: open the app, sign in, open the browser console and run
   `setTimeout(() => { throw new Error('Sentry test') })`. Within a minute the error should appear in Sentry under
   Issues, tagged with your role and company. Resolve it afterwards.

### Recommended (5 minutes)

- **Readable stack traces** (source maps). Without these, stack traces point into minified code. In Sentry create an
  **Organization Auth Token** (Settings > Auth Tokens) and add three more Vercel variables (Production and Preview):
  - `SENTRY_AUTH_TOKEN` = the token (mark it Sensitive)
  - `SENTRY_ORG` = your organization slug (from the Sentry URL)
  - `SENTRY_PROJECT` = the project slug, e.g. `shippingdesk`

  The build then uploads the source maps to Sentry and deletes them from the deployment, so they are never served
  to users. If the upload ever fails, the build still succeeds.
- **Allowed domains**: Project Settings > Security & Privacy (or Inbound Filters): set Allowed Domains to the app's
  domain, so no one else can send events with the DSN.
- **Privacy settings**: in the same page, keep the Data Scrubber on and turn on "Prevent storing of IP addresses".

## Suggested alert rules

Sentry emails you about new issues by default. Useful additions (Alerts > Create Alert > Issues):

1. **New error at RKS**: when a new issue is created, and the tag `company` equals the RKS company name, email
   immediately. RKS is live with real clients, so these matter most.
2. **Error happening a lot**: when an issue is seen more than 10 times in 1 hour, email. Catches render loops and a
   broken screen many people hit.
3. **Many users affected**: when an issue affects more than 3 users in 1 hour, email.
4. **Refused requests spike**: when an issue with tag `kind` equals `request_failed` is seen more than 20 times in
   1 hour, email. This is the "feature appears then vanishes" pattern (a 400/403 from Supabase right after load).
5. If your plan offers performance alerts: page load (p75) above 4 seconds for 15 minutes, for the app's lag.

## Reading what comes in

- Filter issues by tag: `company:…`, `role:staff`, `kind:render_error` (a tab that failed to draw),
  `kind:request_failed` with `http_status:403` (row security refused) or `400` (a bad query).
- Open an issue to see the breadcrumbs (clicks and requests just before it) and, if captured, the masked replay.
- Performance > the page's transactions show which Supabase calls were slowest on that page.

## Tuning (optional Vercel variables)

| Variable | Default | What it does |
| --- | --- | --- |
| `VITE_SENTRY_TRACES_SAMPLE_RATE` | `0.1` | Share of page loads whose timings are recorded (0 to 1). |
| `VITE_SENTRY_REPLAYS_ON_ERROR_SAMPLE_RATE` | `1` | Share of errors that keep a masked replay. `0` turns Session Replay off. |
| `VITE_SENTRY_ENVIRONMENT` | Vercel's environment | Name shown in Sentry, e.g. `production`. |

The free plan has monthly limits on errors, timings and replays; lower the rates above if the usage page gets close.

## Notes

- **Server side**: the app has no server of its own besides `api/mail-check.mjs`, which is off. Supabase is called
  from the browser, so every Supabase call shows up as a timed request, and refused ones as `request_failed` issues.
  Errors inside the database itself (functions, triggers) are in Supabase's own logs.
- Ad blockers can block Sentry for some users; their errors still reach the in-house error log.
- RKS client data does not go to Sentry, but Sentry is a new outside service holding error reports about the app;
  worth a line to Siddharth.
- Code: `src/lib/sentry.ts` (start-up, tags, forwarding), `src/lib/sentryScrub.ts` (privacy filters),
  `src/lib/errorTracking.ts` (forwards error-boundary and Supabase failures), `vite.config.ts` (source maps).
