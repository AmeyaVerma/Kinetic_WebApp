# kr/091 No LUT number needed for a debit note to an agent (RKS and Kinetic freight)

**What changed.** The debit note to an agent, and the rebate note from the SOA, no longer stop with "The LUT number is blank". The daily check no longer lists it. When a LUT number is filled it still prints; when blank the line is left out. The agent's country and the day's USD rate are still needed. Export tax invoices keep their own check.

**Database.** SQL 4048 (after 4047), before the website. Undo: 4048_undo.sql. **Functions (edge).** None.
