# kr/096 A booking on a debit note to an agent is not offered again

Asked by Siddharth on 29 Dec 2026. RKS and Kinetic (freight and NVOCC).

- + New, Agent Debit Note: a shipment that is on a standing debit note to that agent is no longer in the list. One line under the list says how many are not shown and on which notes.
- Cancelling the note brings its shipments back.
- The database refuses it too, so two people cannot note the same shipment.
- Counted per House BL: other BLs of the same booking can still be chosen.
- Notes already made are not changed.

Database: `4050_agent_note_booking_once.sql`, before the website. Undo: `4050_undo.sql`, and revert the merge.
Tests: `tests/soa/agent-note-booking-once-db.sql`, `tests/soa/agent-note-hbls-db.sql` (on a copy with 4043 to 4050).
