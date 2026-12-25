# Fedrex cards: RKS glass, readable (Siddharth, 20 Dec)

His words: "there is no glass look for fedrex in the cards like fedrex in dark mode, fix it now, its barely readable, make the cards exactly as rks's and make sure its readable"
and "like rks, some data should be shown in glass mode with the bg in fedrex home too".

## What was wrong
Fedrex screens draw their cards with components/cfs/ui.tsx (Card, Tile, Table). Those used `bg-card` (the solid surface),
which none of the RKS glass rules match, so in dark every Fedrex card was a flat solid box and grey text sat at the old muted grey.

## What changed (Fedrex only; RKS and Kinetic pixel-identical before and after)
- Home (pages/cfs/CfsF9.tsx, CfsHome) now uses the RKS Home layout and the RKS components themselves (ops/ui OpsPage, Stat, Card, InHero):
  greeting + date in the band, New job order top right, four key figures as glass cards on the band
  (Job orders open, At the port, In CFS, Free days ending), then Yard (Pipeline, Customs pending, Cleared awaiting delivery,
  Long outstanding) and Billing (Out not invoiced, Approvals), then Work to do today and the gate chart.
  Same ticks as before decide which figures show.
- cfs/ui Card, Tile, Table, NoAccess, the Reports table and the job order header carry `.fx-card` and get the RKS glass in dark.
- fedrex-glass.css: the Fedrex glow is coral and amber, much lighter than RKS's navy, so the RKS glass (white 0.04) over it left grey
  text near 3:1. Fedrex glass = RKS glass over a dark warm tint (rgba(20,11,10,.6), hero cards .45) with a 16 px blur.
  Dark muted text #A8988F -> #BDAFA8. Light band's amber end deepened (#D88A1E -> #96500E) and hero cards tinted so white reads.
  Dark main button on the band: #C4372F -> #A0560C so its white label reads.
- Gate out bar uses the strong green (was the pale chip green, invisible in dark).

## Checked
Mock-data render of 19 Fedrex pages, dark and light, measuring every text inside a card against the pixel behind it: all at or above
WCAG AA (4.5:1 body, 3:1 large). RKS Home dark and light: 0 changed pixels.

## Light and dark switch, smooth (20 Dec, his words: "the transition from light mode to dark mode is very rusty, smoothen it out, for all pages in fedrex")
- Cause: after the page cross-fade, about 80 links, buttons, cards and the top bar each ran their own 150 to 600 ms colour fade,
  so the page changed in pieces. motionKit.withThemeFade now puts .fx-theme-swap on <html> for Fedrex during the switch, and
  fedrex-glass.css turns every element transition off while it is there. Result: 0 element transitions during the switch on every page.
- The cross-fade is 360 ms, eased (RKS stays 250 ms). The card blurs added earlier today are gone (the tint carries the contrast,
  and a blur under every card made each frame of the fade costly).
