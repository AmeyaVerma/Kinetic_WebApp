# Changelog

What went live, newest first. Kept by the Release & QA session.

## 26 Dec 2026: health check fixes

Built by Code health and Security (`claude/security-health-checkup`, commit `2b1d73a0`). For RKS, Kinetic and Fedrex.

**Fixed**
- Settings: Year close and Monthly export open their own page again; Emails too.
- The "Saved" tick on a button can no longer break the tab.
- A save that fails now says so.
- Salary: changing the month while a line is saving no longer shows the old month's lines.
- Kinetic rates: adding and removing a line. Monthly export: rows of the last day of the month.
- Master Data, Vendors, CFS: Add works. Purchase PDFs open in the simple view.
- Fedrex: tariffs (new, New version, copy) and the Masters lists.
- Booking history and the audit export show the names of colleagues from another company.

**Security**
- Signing PIN: every try is counted before the PIN is checked, so the lock after 5 tries cannot be passed.
- SOA approval: the second Admin is counted by the Admins of that company.
- A signed BL's record keeps a fingerprint of the file before and after signing.
- Invite links lead only to our own site. New response headers. Updated packages.

**Live steps:** SQL 3450 and 3451; functions sign-document (v8), invite-member (v7), report-mail (v3), push-send (v7); website.

**Not deployed:** `bl-auto-check`. Its only change is a safer comparison of its key; it goes out with the next release of that function.

**Roll back:** website first, back to deployment `dpl_3qCfQnMNMfEsoRAnpVcStMvjLFsX` (commit `6ac4c3c4`) in Vercel, and revert the merge on `main`. Then deploy the four functions from
`6ac4c3c4`, keeping their JWT settings (push-send off, the others on). Only after sign-document is back: `3451_undo.sql`, then `3450_undo.sql`.
