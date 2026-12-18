# Remarks cell: the whole cell is the click target (Siddharth 18 Dec)

His words: "please make the hitbox for add remark larger atleasy the whole square it has as its hard to not make a mistake and press the whole booking".

- `src/lib/cellOpen.ts`: `openCellEditor` goes on the `<td>`. A click anywhere in the cell opens that cell's editor (the button marked `data-cell-open`),
  or focuses the box if it is already open, and stops the row click, so the booking does not open. A read-only cell (closed or cancelled booking,
  or no edit right) has no editor, so the click goes through and the row opens the booking as before.
  `CELL_OPEN_CLASS` gives the whole cell a pointer and a hover colour, only when it holds an editor (CSS `:has`).
- `DataTable` column option `cellOpens`. Used by:
  - Bookings list, Remark column (`src/pages/FreightPage.tsx`, `InlineRemark` in `src/components/list/InlineCells.tsx`)
  - DSR, Remarks column (`src/components/ops/OpsDsr.tsx`, `DsrRemark`)
- Customer sheet (`src/components/ops/OpsCustomerSheet.tsx`, `SheetRemark`) has its own table; the same handler is on its Remarks `<td>`.
- The remark buttons are now full width of the cell (`w-full`, same max width as before).
- No SQL, no data change.

PUSHED: main 94e0be6 (Remarks cell click target), no SQL
