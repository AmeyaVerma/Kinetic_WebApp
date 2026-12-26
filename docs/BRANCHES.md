# Branches

Nothing goes into `main` before Siddharth has said yes to that branch. Fedrex Dev takes Fedrex live, Kin/Rks Dev takes Kinetic and RKS live, never both at the same moment (Siddharth, 27 Dec). Merge in number order, one at a time, with the tests run after each merge. No branch is deleted without their yes.

- Names: `fr/NNN-short-name` for Fedrex Dev, `kr/NNN-short-name` for Kin/Rks Dev. Each counts in its own series; a number is never used twice.
- SQL numbers: 3900 to 3999 Fedrex, 4000 to 4099 Kin/Rks Dev, 4100 to 4199 spare.
- Status: building, ready for QA, approved, merged.

## Fedrex (fr)

| No. | Branch | What it is | Built by | SQL | Status | Tests | Merge commit |
|---|---|---|---|---|---|---|---|
| 001 | `claude/fedrex-dev` (old name kept) | The CFS app like RKS, customer's tariff on invoices, Zoho bank lines, boxes and documents from uploads | Fedrex Dev | 3900 to 3905 | approved by Siddharth, 27 Dec; Fedrex Dev takes it live | release tests on main `914475f5`, 27 Dec | |

## Kin/Rks (kr)

| No. | Branch | What it is | Built by | SQL | Status | Tests | Merge commit |
|---|---|---|---|---|---|---|---|
