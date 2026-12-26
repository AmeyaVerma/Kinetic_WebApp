# claude/compassionate-darwin-roc6f3 (ERP Functionalities session)

## 26 Dec 2026: branch `claude/compassionate-darwin-roc6f3`

**Not ready. Do not merge this branch as it stands.** Its application files are older than `main`, so a full merge would take out screens that are live.

- Safe to take on its own: the commit that adds `CLAUDE.md`. The same file is on `claude/security-health-checkup`; `claude/beautiful-ritchie-a7pb7x` has a shorter one. `main` needs one of them, so that new sessions read the rule.
- Being built, not on this branch yet: Kinetic BL maker, BL and DO release rules, agent agreements and SOA, containers and free days; for RKS and Kinetic, office expenses, the new MIS tab and local charges. A new entry follows when they are joined and tested.
- Siddharth wants to see previews of the Kinetic work and say yes before it is released.
- Already live before this rule: `6ac4c3c4` on `main`, the Kinetic BL backside (the owner's own PDF page). Undo: revert that commit. PIN signing was not tested on the live system.
- Known on `main`: `tests/layout/no-glow.test.mjs` fails since `e00b7ecd`; it expects `no-glow.css` to be the last style import, and `screen-edges.css` now is.
