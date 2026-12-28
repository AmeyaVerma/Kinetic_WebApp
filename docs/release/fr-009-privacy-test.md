# fr/009-privacy-test (test only)

Status: ready, waits for Siddharth's yes. No SQL, no function, no change of the website.

- `tests/access/privacy.test.mjs` asked for the portal button "Correct or delete my data" on every privacy page. Fedrex has no portal; its page says to write to the contact person (live since fr/008). The test now asks for that at Fedrex. RKS and Kinetic: the same as before.
- The test was only in `npm run test:access`, so neither the release checks nor GitHub ran it. It is now part of `npm run check`.

Undo: revert the merge commit.
