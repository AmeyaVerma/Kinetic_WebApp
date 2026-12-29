# kr/082 Agent debit note without a tax invoice, set off in the SOA (RKS and Kinetic)

**What changed.** Invoicing, + New has "Agent Debit Note" for Admins. Choose the agent, the month of the SOA, an optional booking, and type what it is for with the amounts. It gets its own number, stands as one line on that agent's SOA for the month and is set off against what we owe the agent. Open PDF and Cancel sit on the SOA. A cancelled number is kept. At Kinetic the note goes on the NVOCC SOA or the freight forwarding SOA, as chosen.

**Database.** `4043_agent_debit_note.sql` first, then the website. Undo: `4043_undo.sql`.

**Functions.** None. Not sent to Zoho.

**It is refused, with the reason on screen, until** the LUT number (RKS), the country of the agent, the USD rate of the day and, for Kinetic NVOCC, the agent-papers company details are filled in.

**Tested on local copies.** SQL run, undo, run again; staff refused in the database; the same press twice makes one note; an approved SOA takes no more notes; the month's own debit note leaves these lines out; cancel. Screens at RKS, Kinetic NVOCC and Kinetic freight, PDF, phone width. Type check, lint and build pass.
