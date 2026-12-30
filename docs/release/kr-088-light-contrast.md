# kr/088 More contrast in light mode (RKS and Kinetic)

Asked by Siddharth, 29 Dec 2026: "make the screen for light mode a little more contrasty, some people find it very hard to read". Website only, no database change. One file: `src/styles/light-contrast.css`, loaded last.

- Small labels and grey text darker, hints in empty boxes darker, boxes to type in with a clear edge, card edges and table lines visible.
- Locked boxes show their words at full strength (they were faded to 60%); a grey fill and a softer edge show they are locked.
- Not changed: company colours, the dark look, Fedrex, printed papers and PDFs.

Roll back: revert the merge commit.
