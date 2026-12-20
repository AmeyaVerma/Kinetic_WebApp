# Full-width shell for RKS and Fedrex (Siddharth, 20 Dec)

His ask: "why is the ui using only half the screen, make sure it uses the whole screen, the logo should be at the left corner,
profile, notification and others on the left, make use of the whole screen, enforce something to make sure whole desktop screens
are used for any screen size. make sure this is applicable to both fedrex and rks". Asked whether profile and notifications go
top-right, he said "yes left".

## What changed
- `Layout.tsx` sets `html[data-shell="full"]` for RKS and Fedrex (`fullWidthShell` in `layout/shellPrefs.ts`). Their `<main>`
  is `.app-main` with no `max-w`/`mx-auto`. Kinetic keeps the old centred `max-w-[1480px]` page, unchanged.
- `styles/full-width.css` (imported after `glass.css`):
  - one side padding `--shell-pad: clamp(16px, 2vw, 40px)` for the page, the RKS top bar, the RKS hero and the Fedrex top bar,
    so their left edges line up at any width (16 px phone, ~26 px at 1280, ~38 px at 1920, 40 px at 2560);
  - lifts the 1480 px caps on `.rks-topnav` and `.rks-hero-slot`;
  - **enforcement**: every page's outer box (`main .page-in > *`) and a centred `mx-auto max-w-*` box directly inside it always
    take the full width. Dialogs, `.fixed`, `.absolute` keep their width; a paper preview can opt out with `.keep-width`
    (used on the Fedrex invoice drawn at A4 size).
- (Superseded below) Top bar tools on the left: `TOOLS_ON_LEFT = true` in `shellPrefs.ts`.
  - RKS: logo, then company, light/dark, warnings, bell, profile, a thin divider, then the menu; search at the right end.
  - Fedrex: light/dark and bell before the company and CFS selector; search at the right end. Its logo is already in the top-left of the side rail.
  - From 640 px up, their pop-ups open to the right of the button (`.shell-tools-left`), so they stay on screen.
  - To put the tools back at the right end, set `TOOLS_ON_LEFT = false`; nothing else needs to change.
- `tests/layout/full-width.test.mjs` (in `npm run check`, or `npm run test:full-width`) fails if the caps come back.

## Not touched
Login and company picker (another thread), the RKS animations, Kinetic's layout.

## Update, 20 Dec 1:56 PM IST: icons to the top right
His words: "put these on the top right, you can make the search box a little smaller so theres space, implement the same on fedrex"
(his screenshot showed light/dark, warnings, bell, profile).
- RKS (`RksTopNav`) and Fedrex (`FedrexTopNav`): logo and company switcher (Fedrex: plus the CFS picker) top-left, then the menu,
  then the search (now `md:max-w-[16rem]`, was 22rem), then light/dark, warnings (RKS), bell and profile in the top-right corner.
- `TOOLS_ON_LEFT` is gone; only the company switcher keeps `.shell-tools-left`, so its list opens to the right.
- 1:57 PM IST, his words: "also remove control k from the search box, from rks and fedrex both". The "Ctrl K" label is gone from the
  RKS search (`GlobalSearch`, Kinetic keeps it) and the Fedrex search (`CfsSearch`). The Ctrl K shortcut itself still focuses the box.
