# claude/compassionate-darwin-roc6f3 (ERP Functionalities session)

## 26 Dec 2026, second entry

**NOT READY. Do not merge, do not run the migrations, do not deploy.** This is round one of two, saved here so that it is not lost. Siddharth has seen some previews and has not approved it yet. A final note replaces this one when round two is joined and tested.

The branch now holds everything that was on `main` at `6ac4c3c4`, plus round one:
- Kinetic: BL maker with Admin approval, BL and DO release rules, agent agreements and monthly SOA, port invoices, containers, stages and free days.
- RKS and Kinetic: office expenses, MIS tab in Company report, local charges.
- Groundwork for round two: switches per feature and company (all off), keyboard use of lists and pop-ups.

Database: `supabase/migrations/3500` to `3605` and `3620`, 38 files, each with an undo file, none run on the live project. Run order is the file number, each file as one transaction. A second run of a file stops by itself. Database and website must go live together. The undo files keep the added empty columns and tables.

Edge functions: none in this entry are to be deployed.

During the run: pause the frequent database jobs (`bl-auto-check`, `push-run`, `ops-alerts`) and switch them on again after. On 25 Dec they locked against the release (two failed runs, no harm).

Tested on a local copy only: every migration forward, twice and back; the rules as six people, an agent, a customer and without a login; RKS and Fedrex answers before and after; the main screens in a browser. Not tested: the live database and logins, PIN signing, real files, WhatsApp, e-mail, Zoho, a real phone.

Known on `main` too: `tests/layout/no-glow.test.mjs` fails since `e00b7ecd`.

Already live before the release rule: `6ac4c3c4`, the Kinetic BL backside. Undo: revert that commit.
