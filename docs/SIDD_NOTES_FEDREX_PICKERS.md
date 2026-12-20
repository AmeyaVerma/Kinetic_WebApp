# Fedrex pickers the RKS way (20 Dec)

Siddharth: "why is the menu like this, fix it" (the browser's black datalist on the job order Customer field) and
"make sure the drop down menu is the same format as rks, and add new is there for all menus which are connected to the master".

All in `src/components/cfs/Pickers.tsx` (Fedrex only; RKS and Kinetic untouched):
- `MasterPick` (holds a name) no longer uses a `<datalist>`. `Pick` (holds an id) replaces native `<select>` on master-backed and long lists.
- RKS master-picker look in the Fedrex tokens, light and dark: starts-with matches first, then word-start, then contains; typed letters marked;
  arrow keys / Enter / Esc / Tab; × and Backspace clear where blank is allowed; "+ Add new “typed”" at the bottom of the list plus "+ Add new" by the label.
- The list is drawn in a portal at `position: fixed`, so table cells (overflow-x-auto) and pop-ups never cut it off, and it flips above near the bottom.
- The "Not in the master list" note shows only once the list is closed (it was hidden under the browser list).
- Add forms open with the typed text filled in. New: `AddZohoPartyModal` (customers, vendors; Zoho ID `ERP-…` = added in the ERP,
  to be matched when Fedrex Zoho is connected), `AddLookupModal` (Masters > Lists), `AddChargeModal` (charge master).

Fields changed
- Job order: Customer (+add), CHA, Shipping line, Vessel, Voyage, Consignee, Shipper (add now prefilled), CFS (no add: added in Settings),
  container Size (+add), container Cargo (+add).
- Purchase bill: Vendor (+add), Job order, Charge (+add). Credit/debit note: Invoice.
- Sales invoice: CFS (no add), Job order, Billing party (+add customer), Add charge (+add).
- Tariffs: New version > add charge (+add), New tariff > Customer (+add).
- Vessels: Add a voyage > Vessel (+add vessel, then the voyage form opens).
- Reports: Customer and Shipping line filters. DSR: customer filter. (Filters: no add.)
Left as plain short lists, like RKS: GST, Kind, Source, Type, Delivery, RCM, Lot, Container on a bill line, report/view/BL type, file kind, leg, mode, yard exam/scan/customs.
