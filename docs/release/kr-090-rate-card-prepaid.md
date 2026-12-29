# kr/090 Payable to line and Rebate on every Rates card (RKS and Kinetic freight)

**What changed.** The Rates card on a booking's Overview hid Payable to line and Rebate when the MBL is Prepaid. Both now stand on every booking, as totals and in Edit. On a prepaid booking they are kept, and a line under the card says that the rebate does not go on the agent's SOA (the rule itself is unchanged). Total profit is unchanged: Sell - Buy - Incentive.

**Database.** None. **Functions.** None. Website only.

**Tested on a local copy.** Prepaid booking: typed, saved, read again; SOA and profit the same before and after; collect booking as before; phone width; type check, lint, build.
