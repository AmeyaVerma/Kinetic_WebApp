# fr/009-privacy-test (test only)

Status: MERGED, 28 Dec 2026, approved by Siddharth. No SQL, no function, no change of the website.

- `tests/access/privacy.test.mjs` asked for the portal button "Correct or delete my data" on every privacy page. Fedrex has no portal; its page says to write to the contact person (live since fr/008). The test now asks for that at Fedrex. RKS and Kinetic: the same as before.
- `scripts/test-release.mjs` took `tests/access/run.mjs` for a file that runs all tests of its folder, so three suites were left out of every release check and of GitHub: privacy, features, sets. They run now, and all three pass. No other folder was affected.

Tested: `npm run test:release -- --quick`, 112 of 112.

Undo: revert the merge commit.
