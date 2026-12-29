# kr/078 Rates card on the RKS booking Overview

**What changed.** When a booking has no rates, the Rates card shows Sell, Buy, Payable to line and Rebate as "Not set" with a full "Enter rates" button. Before, it showed "No rates yet." and a small "Enter" link that was not noticed. When rates are saved, "Edit" is a button. The form that opens, the rights and the saving are unchanged. Admins only, as before.

**Kinetic.** No change needed: its Overview already shows the rates form open.

**Database.** None. **Functions.** None.

**Order.** Can go first, on its own. kr/064 and kr/071 change the same file, `src/components/rks-booking/OverviewGlance.tsx`: check that file when they are merged after this.

**Tested on a local copy.** An Admin opens a booking without rates, presses "Enter rates", types sell, buy, payable to line and rebate, saves, and sees them on the card, also after a reload. The three staff logins do not see the card. Type check, lint and build pass.

**Phone.** The button and the form also open at phone width, with no sideways scroll.

**Undo.** Revert the merge commit; nothing in the database to undo.
