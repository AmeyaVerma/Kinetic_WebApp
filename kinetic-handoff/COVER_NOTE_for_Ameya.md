Hi Ameya,

This is the pack for the Kinetic NVOCC module. Start with Kinetic_NVOCC_dev_spec.pdf, then the mockups.

- Kinetic_NVOCC_dev_spec.pdf: screens, fields, statuses, numbering, roles, D&D, M&R, agreements, portals, DB changes.
- mockups/: 33 screens, Admin and staff views, plus 4 portal screens. Figma file key tO83zIz4oBefqzKkoLXlbW.
- flow/: the full process flow, each step names its screen.
- sql/: migration drafts with RLS. Nothing is applied anywhere. They pass 70 checks on a local Postgres copy (README inside).
- code/: TypeScript types and helpers that match the SQL.
- docs/: build order, test checklist, portal RPC outline, the 11 Dec decisions (with their kl_settings keys) and data issues.

Two rules matter most. Staff never get sell, buy, rebate, profit, commission or SOA, including in API responses and exports. KLF should run on the same code as RKS, with settings only.

The open decisions were settled on 11 Dec; they are in docs/decisions_and_data.md and seeded in kl_settings.

Siddharth
