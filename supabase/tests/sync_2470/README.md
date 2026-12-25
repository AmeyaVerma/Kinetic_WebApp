# 2470-2479 sync files: local test

Runs 2470, 2471, 2472, 2473, 2474 (twice, to prove they re-run safely), then the 2479 backfill, then 30 checks, then every undo, on a
throwaway local Postgres 16. `00_stub.sql` holds the live columns (21 Dec 2026) and the live functions these files lean on. Never run
it on Supabase.

```bash
cd supabase/tests/sync_2470
createdb sync2470 && psql -d sync2470 -v ON_ERROR_STOP=1 -f 00_stub.sql && psql -d sync2470 -f 10_data_and_tests.sql
```

Last run (21 Dec 2026): 30 ok, 0 failures, undo put everything back. `20_keydates.sql` (own database, after `00_stub.sql`): 6 ok.

Order on the live database, after a look at the results of `2479_preview.sql`: 2470, 2471, 2472, 2473, 2474, then 2479, then `2470_proof.sql`.
Undo in reverse: 2479_undo, 2474_undo, 2473_undo, 2472_undo, 2471_undo, 2470_undo.
