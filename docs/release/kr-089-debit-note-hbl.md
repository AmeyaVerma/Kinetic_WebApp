# kr/089 Agent debit note: choose the HBL numbers (RKS and Kinetic)

**What changed.** Invoicing, + New, Agent Debit Note: once the agent is chosen, that agent's own HBL numbers are listed with a search (HBL, booking, container or port). Tick one or more; the booking fills by itself. With several HBLs each line can be for one HBL or for all. The PDF prints every HBL with its booking, ports, how many containers of which type, and the container numbers. The SOA line names the HBLs too. Without an HBL the note works as before.

Changing the agent clears the choice. The database gives and takes only HBLs on that agent's bookings (freight: the agent on the booking; Kinetic NVOCC: the agent at the POL or POD). What is printed is kept on the note.

Also fixed: "Open PDF" ignored clicks for two seconds right after the note was made.

**Kinetic NVOCC, several HBLs on one booking:** the containers show only after they are divided between the BLs on the booking; the form says so.

**Database.** `4046_agent_note_hbls.sql` first (needs 4043, which is live), then the website. Undo: `4046_undo.sql` (refused while a note has HBLs).

**Functions.** None.

**Tested on local copies.** SQL run, undo, run again; `tests/soa/agent-note-hbls-db.sql`; another agent's HBL refused; staff refused; screens and PDF at RKS and Kinetic NVOCC, phone width; type check, lint, build.
