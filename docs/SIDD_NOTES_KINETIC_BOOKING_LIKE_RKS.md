# Kinetic NVOCC booking, lifecycle and MNR like RKS (Siddharth 18 Dec)

Front end only. No database change: uses the live tables booking_milestones (lc_ keys) and container_activity_marks.

- Booking page tabs in the RKS order: Overview, Shipment, Container info, Documents, Lifecycle, Rates (Admin), Invoicing, History.
  Old links (?tab=boxes, agents, product, yard) open the tab that holds them now.
- Overview: origin agent, destination agent, depot and surveyor card. Shipment: parties and agents, depot/surveyor/CHA, shipment details, product info.
- Container info: CRO and boxes, box lines (numbers, seals, weights), box activity dates (one box or the whole lot / chosen boxes).
- Lifecycle: Operational, Document and Container steps (spec v2 Q10 lists). Container steps are per box and tick themselves once every box has its date.
- Header: the RKS lifecycle ship replaces the dot strip.
- Free days & M&R: MNR tracking first, M&R repairs, Free days & D&D last. MNR tracking has NVOCC bookings (same box dates) and Freight jobs.
- Depot moves page removed; /fleet/moves opens MNR tracking.
- Known gap: box fleet status and the Free days & D&D clocks still read the old box moves (container_events, 0 rows today). Linking them to the
  booking's box dates needs the spec v2 SQL 011 sync.

PUSHED: branch claude/kinetic-booking-like-rks (preview). Not on main until Siddharth says yes.
