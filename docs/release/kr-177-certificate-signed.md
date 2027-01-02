# kr/177 A freight certificate is never given out unsigned

## What changed
January change 44, RKS and Kinetic, freight forwarding and NVOCC. When the sign and stamp do not go on, the issued certificate is locked: no View, Download or portal, and "Sign again" for the person who issued it (anyone else sees who that is, and can re-issue). The preview downloaded from the window is always named DRAFT.
January change 43: the certificate was compared with the reference; the template is unchanged.

## Database
SQL 4097: `cert_locked`, `cert_locked_list`, a restrictive read rule on the stored files, a trigger for the portal, two indexes. No data is changed.

## Rules
Only certificates issued after 4097 has run. Files uploaded by hand are not touched. The number is not used up twice: signing again keeps it.

## Order
After kr/176. SQL 4097 first, then the website. The function sign-document is unchanged.

## Tested
`tests/kinetic/certificate-locked-db.sql`; in the browser on the test copy: RKS issue with no signature picture (locked), sign again (opens, stamp in place), Kinetic NVOCC locked. Not looked at: phone, dark, Kinetic freight in the browser.

## Undo
Revert the merge, then `4097_undo.sql`.
