Local test for 2480 (voyage master cut-offs, legs <-> voyage sync). On a scratch Postgres 16:
psql -d t -f 00_stub.sql -f 01_vf.sql -f ../../migrations/2480_kl_voyage_master_cutoffs.sql -f 20_tests.sql
All 16 rows should read ok = t. (21 Dec 2026: 16/16; undo + re-apply also checked.)
