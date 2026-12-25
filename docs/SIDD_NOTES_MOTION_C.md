# RKS animations part C (Siddharth, 21 Dec 2026: "Go on both", six light ones)

His words on the call: animations "which doesn't slow the website down or which doesn't cause glitches". So: RKS only
(`html[data-tenant='rks']`, not Fedrex or Kinetic), transform and opacity only, no glows or shadows, nothing on blurred glass,
off under Reduce motion (index.css zeroes durations; JS checks motionOn()). CSS: `src/styles/motion-more-c.css`. JS: `src/lib/motionKit.ts`.

- C1 checkbox pop: `installMotion` listens for `change` on `input[type=checkbox]`; on a tick (not untick, not boxes that load ticked) it replays `.m-check-pop` (scale 1.18, 260 ms). Custom `role=checkbox` buttons (My to-dos) keep their own tick.
- C2 table rows fade on page change: a click on a `Previous page` / `Next page` button replays `.m-page-fade` (opacity, 180 ms) on the tbody just above it. Rows keyed by id already rose in again (row-in / motion 17); this makes every paged table do the same, index-keyed ones included.
- C3 Home cards lift 2px on hover: HomePage wraps the RKS Home in `<div class="m-home contents">` (no box, no layout change). Cards (`.ops-card`, `.metric-card`, `.rounded-card.bg-surface`) move 2px up; shadow and border unchanged; a card inside a card doesn't lift on its own; glass panels and the hero strip (portalled outside) stay still.
- C4 empty messages fade and rise: EmptyState already rose (motion 20). Added `.m-empty` on the Home card empty lines (ActionList, WeekStrip, Bars in rksCards.tsx) and a rule for the single `colspan` "nothing here" row of tables that are not ops/bk/cfs/mnr tables (those rows already rise, motion 17).
- C5 status pop: the booking header status chip was keyed by its label, so on a change it re-mounted and dropped again (motion 37) and its own pop (Chip, motion 21) never ran. Removed the key: it drops in on first show and pops once on a change. Status chips in lists already pop (motion 21).
- C6 month slide: the date boxes (DateInput) open the browser's own picker, which a page cannot animate. The only month calendar of our own is RKS HR > Attendance; its day grid now slides left/right (16px + fade, 200 ms) on Previous/Next month or a picked month, nothing on first show.
