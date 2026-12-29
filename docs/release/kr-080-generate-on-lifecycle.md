# kr/080 "Generate documents" on the Lifecycle tab (RKS and Kinetic)

**What changed.** The Lifecycle card has a "Generate documents" button at the top. It opens a list of the papers the ERP makes for that booking.

- Freight bookings (RKS and Kinetic), imports: Cargo Arrival Notice and Freight certificate, with the same checks and the same window as on the Documents tab. One that cannot be made yet says what is missing. Freight exports have no such paper, so no button.
- Kinetic NVOCC: export CRO and onboard confirmation; import onboard confirmation, arrival notice, delivery order and off-loading letter, with the same maker as on the step. The small "Make" on the steps now reads "Generate".

**Rights.** Unchanged: the right to generate documents on freight, and those who could make papers on NVOCC.

**Database.** None. **Functions.** None.

**Order.** On its own. Other waiting branches change `LifecycleView.tsx`, `KlLifecycle.tsx`, `KlLifecycleTab.tsx` and `RksDocumentsTab.tsx`: check those files when they are merged after this.

**Tested on a local copy.** RKS as Admin and as Chitra (a freight certificate issued from the list), Kinetic freight, Kinetic NVOCC export and import (an arrival notice made from the list), phone width. Type check, lint and build pass.

**Undo.** Revert the merge commit; nothing in the database to undo.
