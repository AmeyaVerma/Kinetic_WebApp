# RKS animations (Siddharth, 20 Dec 2026: "build all 60, dont merge yet")

Branch `claude/project-thread-je2l9u`, not merged. List: Claude Doc "RKS ERP animations to pick" (items 1-60).

- Kit: `src/styles/motion.css` (+ motion-shell/ops/pages.css), `src/lib/motionKit.ts` (motionOn, replay, flashRow, fieldSaved, onSaved, withThemeFade, installMotion tab/nav slide bar), `src/components/ui/motionKit.tsx` (MTick, useChangeClass, useExit, CountUp), `src/components/ff/RollFigure.tsx`.
- RKS only (`html[data-tenant='rks']`), transform/opacity only (exceptions: short cell tint for 18/38, SVG tick stroke), first 15 rows only, nothing on backdrop-blur, off under reduce motion (index.css zeroes durations; JS checks motionOn()).
- Not built because the screen has nothing to animate: 26 (no custom tooltips), 36 connecting line (no line), 45 history line (plain table), 47 pendency bars (table, no bars), 48 unread dot (no read state). 30 put on RKS "My day" Mark done (Needs your attention has no clear action on RKS). 53 on "Payments seen in Zoho" Mark paid (payment advice confirm screen not built yet). 25 on the one copy button (Issue document dialog).
- Tests: tsc, oxlint, build and all offline tests pass; smoke/roles/readback need live credentials.
