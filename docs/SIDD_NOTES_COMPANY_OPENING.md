# Opening RKS or Fedrex: one colour screen from the picker to the app (20 Dec)

Sidd's ask (main chat, 3:53 PM): "also, when we choose rks and fedrex, in the company, let the transition animation be better than what it is now, its weird now, make it better".

What it was: picked card grows a little (0.45 s), then the page reloads (white page), a spinner or "Checking sign-in security..." on a plain
page, then a dark RKS ribbon screen (white logo tile) or, for Fedrex, the generic intro (white logo box, Kinetic green line), then the app.
Four different looks in about 3 seconds.

Now (RKS and Fedrex only; Kinetic unchanged):
1. Picker: the other cards and the title sink and blur; the picked card fills with the company gradient and grows to the whole screen (0.78 s).
2. Reload: index.html paints the same gradient before any script runs (html[data-handoff]), so no white page. When the address moves
   (rks./fedrex.shippingdesk.in) the note rides along as ?sd-in=<kind> and is taken off the address straight away.
3. Loading steps (BootLoading, MfaGate, OtpGate, DataUseGate): the company veil instead of a spinner: two slow glows, the logo rising out
   of a blur on a frosted pane (RKS glass logo, Fedrex white logo, no white boxes), the name, a thin light running along a line.
4. App ready (CompanyIntro): the same veil carries on (one clock across screens, so the logo never restarts), holds until about 1.3 s
   from its first frame, then the pane lifts and the gradient clears to the app (0.64 s). Click or Esc skips.
- Plays only for the company picked (the note is written in setActiveCompany for that company; opening Kinetic clears any older note).
- Reduce motion (system or the app's own setting): no flood, the veil stands still and goes without a fade.
- RKS's plain start screen now shows only under reduce motion (the veil used to lift onto it for a moment).
- Back button to the picker (browser memory) shows the cards again. A failed company switch gives the cards back.
- Ameya's ship on the lifecycle and the sign-in globe are untouched. Old RKS ribbon CSS removed from index.css.

Files: src/lib/companyHandoff.ts, src/components/ui/CompanyVeil.tsx, src/styles/company-handoff.css, index.html, CompanyIntro.tsx,
CompanyChooserPage.tsx, useAuthStore.ts (setActiveCompany), App.tsx (BootLoading), MfaGate/OtpGate/DataUseGate, StartScreen.tsx,
main.tsx. Test: node tests/layout/company-handoff.test.mjs (16 checks; also in npm run check). No SQL.

## 20 Dec, 4:14 PM: logo pane as glass (RKS and Fedrex)
Sidd: "lets make this card a glass just like the others and not just a colour block" / "for both rks and fedrex".
The pane read as a solid blue block (flat colour behind it, blur + saturate 140% only deepened it). Now: picker-card glass (11-3% white,
bright edge, top highlight, soft diagonal sheen, blur 26px, saturate 115%) and a third light (glow c, red for RKS, amber for Fedrex) drifting
behind the pane, so colour moves through the glass. Picture: /mnt/project-files/company-opening/glass-pane.png.

## 20 Dec, 4:18 PM: RKS letters centred
Sidd: "make sure the rks is in the middle, the lines can be out of middle doesnt matter". The RKS logo keeps its speed lines and moves left
by 15.4% of its width (translate), so the R K S letters sit on the pane's centre line over the name. Picture: company-opening/rks-centred.png.
