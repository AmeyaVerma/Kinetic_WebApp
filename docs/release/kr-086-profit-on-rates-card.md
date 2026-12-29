# kr/086 Total profit on the Rates card of the Overview (RKS and Kinetic freight)

**What changed.** The Rates card on a booking's Overview shows "Total profit" beside the other totals: sell less buy less incentive for all containers, in USD, the same figure as in the full rates form. It is blue, red for a loss. While a sell or a buy is missing it says so instead of a figure. Admins only, as the card.

**Database.** None. **Functions.** None. **Order.** On its own.

**Tested on local copies.** RKS and Kinetic freight, laptop and phone: figure equal to the full form, after an edit, a loss, a missing buy. Staff do not see the card. Type check, lint and build pass.

**Undo.** Revert the merge commit.
