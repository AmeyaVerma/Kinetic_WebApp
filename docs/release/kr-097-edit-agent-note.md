# kr/097 Edit a debit note to an agent

Asked by Siddharth on 29 Dec 2026. RKS and Kinetic (freight and NVOCC). Admins only.

- Edit stands beside the note in the Invoices list, on the SOA and under "Made earlier": change its shipments, what it is for and the amounts.
- Its number, date, agent, SOA month and USD rate stay. The line on the SOA changes with it.
- Only while that SOA is open: a freight SOA not approved yet, a Kinetic NVOCC SOA still in draft. A cancelled note cannot be changed.
- Two people cannot overwrite each other: the second one is told to open it again.
- Who changed it and when is kept; the audit log has the old text.

Database: `4051_agent_note_edit.sql`, before the website. Undo: `4051_undo.sql` (stops when notes were corrected already), and revert the merge.
Test: `tests/soa/agent-note-edit-db.sql` (on a copy with 4043 to 4051).
