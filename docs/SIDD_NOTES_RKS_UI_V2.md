# RKS UI v2 (Siddharth, 22 Dec 2026, his "Go")

Branch `claude/rks-ui-v2-22dec`, NOT merged, NOT live. Mockups: artifact "ShippingDesk UI v2 mockups".

His rules: only the visual design (no new cards, data, lanes map, route rows, status strips, side panel, "Needs you today");
keep the RKS gradient; no decorative shapes inside cards; flat 2D buttons only; extra light animations on our judgment.
Later the same night (main chat): every gradient moving; cards frosted, about 20-30% see-through, also on the sign-in and picker.

## Files
- `src/styles/rks-v2.css` (RKS only, html[data-tenant='rks']): v2 corners (card 16, button/input 9), v2 shadow, hero rounded bottom
  + soft shadow (light), title 26 px, flat buttons (no drop shadow anywhere, dark title button keeps the RKS blue-red but flat),
  flat active menu chip, table heads in capitals, row hover tint, frosted top-level cards (tokens below), animations.
- `src/components/rks/RksHeroArt.tsx`: hero ship on a dotted route, port pings, waves; plus the moving hero gradient layer. Rendered from Layout for RKS only.
- `src/styles/shared-v2.css` (all three companies): moving-gradient machinery (`.sd-grad-move`, `.sd-hero-grad`, @property --sd-gx),
  the sign-in button and picker Open button gradients move, thicker frost on the sign-in and picker cards.
- `src/styles/glass-tokens.css`: new shared `--frost-*` tokens. Existing `--glass-*` values untouched, so Kinetic and Fedrex cards look the same until they opt in.
- `LifecycleVesselLine.tsx`: the glass progress line gets class `sd-grad-bar` (moves on RKS only).

## Animations added (transform/opacity; gradients via a custom property on small boxes, transform on the hero; all off under Reduce motion)
1. Hero ship sails the dotted route, the two port dots ping, two waves drift (screens 1200 px and wider).
2. Hero gradient drifts slowly left and right (light mode; dark hero is the clear aurora).
3. Blue-red bars, avatar, lifecycle progress line and the dark title button: gradient slides slowly back and forth.
4. Page title rises in.
5. Page cards rise in one after another (50 ms apart, 4 steps).
6. Hero figures lift 2 px on hover.
7. Home meters and split bars grow in from the left.
8. Home week strip days pop in one after another.
9. Table row hover tint and input focus fade smoothly.

## Merge note
Kinetic's v2 branch (`claude/kinetic-ui-v2-22dec`) edits the same Layout line (hero art). When both merge, keep both:
`{kind === 'kinetic' && <KineticHeroArt />}{kind === 'rks' && <RksHeroArt />}`.
Kinetic/Fedrex can opt into frost and moving gradients by adding their tenant selectors on the same classes and tokens.

## Not checked
- Not seen in a browser (no local browser here; preview needs Vercel login + app sign-in). Frosted cards use backdrop-filter over
  the moving background glows: watch for scroll lag on slow laptops; fallback is dropping the blur and keeping the 76% fill.
