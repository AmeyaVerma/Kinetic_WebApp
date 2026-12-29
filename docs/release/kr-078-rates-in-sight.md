# kr/078 Rates card on the freight booking Overview (RKS and Kinetic)

**What changed.** The Rates card shows the booking's totals: Sell, Buy, Payable to line, Rebate and Incentive ("Not set" while empty; Sell, Buy and Incentive only when the MBL is prepaid). "Enter rates" or "Edit" turns the same card into the boxes per unit, one block per container type. "Save" stores them and the totals come back; "Cancel" keeps what was saved. "All rates and charges" opens the full form as before. A total in USD and one in INR are shown side by side, never added.

It is the same component, load and save as the full form (`AgentRatesSection` with `card`), so there is one record. A save in one is read by the other.

**Contains kr/079** (the rebate From/To box removed).

**Rights.** Unchanged: Admins only.

**Database.** None. **Functions.** None.

**Order.** Can go first, on its own. kr/064 and kr/071 change `src/components/rks-booking/OverviewGlance.tsx`; kr/074 and kr/077 change `src/components/ff/AgentRatesSection.tsx`: check those files when they are merged after this.

**Tested on a local copy.** RKS (as Seema) and Kinetic freight: enter, save, cancel, reload, and a change in the full form shows on the card. The three RKS staff logins do not see the card. A prepaid booking and a phone width checked. Type check, lint and build pass.

**Undo.** Revert the merge commit; nothing in the database to undo.
