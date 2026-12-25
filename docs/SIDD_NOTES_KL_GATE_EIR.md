# Kinetic: depot gate photos and EIR with repair estimates (21 Dec)

His ask (21 Dec, NVOCC extras): gate-in photos and the EIR go on each box, with repair estimates sent for approval.

What was there: M&R estimates (SQL 1008, M&R page) with Admin approve / revise / reject, but the EIR was only a typed number and there were no photos.

New:
- SQL 2511_kl_gate_eir.sql (+ undo, proof). Table kl_gate_eirs, Kinetic only. Writes through kl_gate_eir_save / kl_gate_eir_cancel / kl_mnr_open_from_eir; kl_mnr_eirs for the job card.
  Files in bucket container-files under <company>/gate-eir/<container id>/ (bucket policies from 1220: company staff only).
  A damaged EIR needs at least one photo. Editing an EIR keeps the linked estimate's EIR no. and gate date in sync while the estimate is with M&R or Admin.
  In sync with Lifecycle: with an NVOCC booking, export gate out fills "Empty picked up from depot", import gate in fills "Empty returned at destination depot", only when blank.
- Box page (/fleet/:containerNo): "Gate photos and EIR" card. Add gate EIR: gate in/out, date + IST time, depot (picker with Add new), EIR no., booking, seal, remark, photos (phone camera, shrunk to ~2000 px), EIR scan. Damaged gate-in -> "Open repair estimate" (opens straight after saving a new one).
- M&R page job card: the gate-in EIR's photos and scan sit above the repair lines, so Admin sees the damage while approving.
Who: Admin, M&R (mnr.jobs.use / mnr.fleet.use) and kl.equipment.use add; M&R viewers and kl.equipment.view look.
Tested: SQL on a local Postgres copy with stubs (refusals, sync fill, no overwrite, estimate link, RKS tenant refused, undo). tsc, oxlint, vite build, tests/mnr, tests/kinetic pass. Not seen in a browser (no login on the cloud box).
