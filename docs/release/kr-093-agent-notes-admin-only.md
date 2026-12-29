# kr/093 Debit notes to an agent: Admins only (RKS and Kinetic)

Asked by Siddharth on 29 Dec 2026.

- Agent Debit Note (SQL 4043) was Admin only from the start: the option in + New, the notes, the SOA pages and the functions behind them.
- New in SQL 4049: an ordinary Debit Note without a tax invoice, addressed to an agent, can only be made and read by an Admin, with its lines. The lines of notes on an SOA are read in their own company only.
- Not changed: debit notes against a tax invoice, and every customer debit note.
- Database only. Run 4049 (after 4048). Undo: 4049_undo.sql.
- Test: `tests/soa/agent-note-admin-only-db.sql` on a copy, signed in as every staff user of both companies.
