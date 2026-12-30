# kr/089 Agent debit note: choose the HBL numbers (RKS and Kinetic)

**What changed.** Invoicing, + New, Agent Debit Note: once the agent is chosen, that agent's own shipments are listed by HBL number, with a search (HBL, booking, line booking, container or port). Tick one or more: at least one is asked for whenever the agent has bookings. With several, each line can be for one shipment or for all. The PDF and the SOA line name each shipment in one line, booking no.-HBL no.-3x20: the line's booking no. (freight; on NVOCC we are the line, so ours). No container numbers and no RKS booking no. What is not on the booking yet says pending. The separate Booking box is gone.

Changing the agent clears the choice. The database gives and takes only shipments of that agent (freight: the agent on the booking; Kinetic NVOCC: the agent at the POL or POD). What is printed is kept on the note.

Also fixed: "Open PDF" ignored clicks for two seconds right after the note was made.

**Kinetic NVOCC, several HBLs on one booking:** the containers show only after they are divided between the BLs on the booking; the form says so.

**Database.** `4046_agent_note_hbls.sql`, then `4047_agent_note_short_shipments.sql`, then the website. Undo: `4047_undo.sql`, then `4046_undo.sql` (refused while a note has HBLs).

**Functions.** None.

**Tested on local copies.** SQL run, undo, run again; `tests/soa/agent-note-hbls-db.sql`; another agent's HBL refused; staff refused; screens and PDF at RKS and Kinetic NVOCC, phone width; type check, lint, build.
