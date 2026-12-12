# SIDD notes: M8 (invoicing, customers, agents, masters) and #36 (Admin workbook library)

Branch: claude/project-thread-5vfyyi, started from origin/main 4e8401c (12 Dec 2026).
Item numbers are Siddharth's manual-test numbers. SQL files are written only, never run: M8 range 0890-0899, #36 range 0795-0799.
Each SQL file has a matching <number>_proof.sql (BEGIN; checks; ROLLBACK;). Screens keep working before the SQL is applied.

## Questions and the choice made (carry on without waiting)

- #93 Unbilled: "past a chosen lifecycle step" is chosen on the card itself (one step for imports, one for exports), kept in this browser (localStorage). No step chosen = every live booking with no Tax Invoice. A Proforma does not count as billed.
- #97 Deleted invoices: the one place is Invoicing > Deleted (count on the tab). The filter-bar button is gone and the Bin no longer lists RKS invoices (it points to Invoicing > Deleted). Kinetic's Bin is unchanged.
- #98 Delete reason: pick-list (Raised in error, Duplicate, Wrong customer, Wrong booking, Wrong charges, Customer cancelled, Other) plus a note; Other needs the note. Server (0890) refuses a reason under 5 characters. The Deleted tab is a table with Booking and Deleted by (0890 list_deleted_invoices_detail; falls back to the old list, showing —, until applied). 0890 patches delete_invoice in place so the 0281 access gate stays.
