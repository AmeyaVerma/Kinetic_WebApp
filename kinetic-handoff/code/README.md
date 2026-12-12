# Kinetic domain code (TypeScript)

`kinetic-domain.ts` mirrors the SQL drafts so the UI uses the same names and rules:
statuses, moves and which ones a role may record, fleet groups, ISO 6346 check, size group,
D&D tariff and a preview of the detention clock and amount, the role matrix from K20,
`stripMoney()` for API responses, approval types and tabs, portal request types, SOA event keys,
and typed signatures for every new RPC (`interface Rpc`).

The database stays the judge: these helpers only grey out buttons and show previews.

Check it (no dependencies):

    tsc -p . && node /tmp/kl-dist/kinetic-domain.test.js

Last run: 34 checks passed, including the same detention example as the SQL test (USD 150).
