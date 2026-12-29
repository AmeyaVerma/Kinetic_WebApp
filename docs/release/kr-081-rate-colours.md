# kr/081 Amounts in the RKS blue and red (RKS and Kinetic)

**What changed.** Sell, Rebate and Profit are blue; Buy, Payable to line and Incentive are red. A loss is red. Before, each amount had its own colour (green, amber, blue, purple, pink), and a zero profit was red. The colours come from one place, so every RKS and Kinetic page that shows these amounts follows: rates card and form, New booking, reports, agent SOA. Dark mode uses lighter tones of the same two. Fedrex keeps its colours.

**Database.** None. **Functions.** None. **Order.** On its own.

**Tested on a local copy.** RKS and Kinetic freight, light, and RKS dark: the computed colours of every amount on the Rates card and the full form. Type check and build pass.

**Undo.** Revert the merge commit.
