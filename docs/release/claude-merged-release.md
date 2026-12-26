# The joined release of 27 Dec 2026 (Release & QA)

Four releases, one after the other: the big build (SQL 3500 to 3764), the RKS customer portal (3800 to 3804), the Kinetic customer portal (3810 to 3830) and the Kinetic agent portal (3840 to 3850).
What each one changes, and how it is undone, stands in the notes of its own branch in this folder.

- `2026-12-27-sql-order.txt`: the exact order the files ran in, each with its fingerprint. The switch files stand after the files they need the website for.
- Every file ran as one transaction of its own, read from the released commit and compared with its fingerprint first. Between two files the temporary helpers (`pg_temp`) are dropped: 3680 stops when those of the file before are still there.
- Rehearsed that way on a copy with the structure of live: the same functions, rules, columns, triggers and switches as on the copy the tests ran on.
