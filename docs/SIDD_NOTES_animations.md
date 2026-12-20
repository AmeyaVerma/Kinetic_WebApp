# RKS animations (Siddharth, 20 Dec 2026: "build all 60, dont merge yet")

Branch `claude/project-thread-je2l9u`, not merged. List: Claude Doc "RKS ERP animations to pick" (items 1-60).

- Kit: `src/styles/motion.css` (+ motion-shell/ops/pages.css), `src/lib/motionKit.ts` (motionOn, replay, flashRow, fieldSaved, onSaved, withThemeFade, installMotion tab/nav slide bar), `src/components/ui/motionKit.tsx` (MTick, useChangeClass, useExit, CountUp), `src/components/ff/RollFigure.tsx`.
- RKS only (`html[data-tenant='rks']`), transform/opacity only (exceptions: short cell tint for 18/38, SVG tick stroke), first 15 rows only, nothing on backdrop-blur, off under reduce motion (index.css zeroes durations; JS checks motionOn()).
- Not built because the screen has nothing to animate: 26 (no custom tooltips), 36 connecting line (no line), 45 history line (plain table), 47 pendency bars (table, no bars), 48 unread dot (no read state). 30 put on RKS "My day" Mark done (Needs your attention has no clear action on RKS). 53 on "Payments seen in Zoho" Mark paid (payment advice confirm screen not built yet). 25 on the one copy button (Issue document dialog).
- Tests: tsc, oxlint, build and all offline tests pass; smoke/roles/readback need live credentials.

## 61-75 (his ask 20 Dec 1:11 PM IST: "build these too, just change the signing you out to 30 mins and 15 mins")
- 61 free-days band pop (OpsFreeDays, MnrTrackingPage); 62 cut-off amber flash (CutoffWarning); 63 amber dot on active tab while a SaveScope has unsaved changes (page-wide, not per tab); 64 Back to top (bottom-left); 65 sticky-header shadow for tables scrolling in their own box; 66 live notification drops in; 67 drop zone glow on booking Documents (KYC has no drop zone); 68 slide on the No-dues bulk bar (only bulk bar in RKS); 69 tap booking no. to copy; 70 container no. tick (ContainerNoTick); 71 rate rolls on FX rates page/settings; 72 idle sign-out banner at 30 and 15 min left (limit still 480 min); 73 offline/online banner (offline failures no longer count toward "can't reach ERP"); 74 approve/reject slide on Approvals "Waiting for you"; 75 Home "up/down N since your last visit" (localStorage per user).
