# Sign-in and company picker in the glass look (20 Dec)

Sidd's ask (main chat, 20 Dec 1:22 PM IST): "make the login screen and company choose match in the shippingdesk the new ui style as rks and fedrex, fix the logos, theyre a little cut from the bottom". Go given in the rks-erp channel.

What changed (no SQL):
- New src/styles/auth-glass.css (loaded in main.tsx after glass.css). These screens sit outside the app shell, so they carry their own colours:
  - Sign-in pages (AuthShell: sign in, forgot password, check your inbox, OTP, new password): `.sd-auth[data-brand]` from loginBrand()
    (RKS blue to red, Kinetic teal, Fedrex amber). Left: the company's gradient hero with the globe (TradeGlobe unchanged). Right: the form on
    a glass card with a brand bar on top, 8 px fields and button, Inter. Dark: aurora page, see-through card, gradient button. Phone: the
    gradient fills the screen behind the card with the line "Every shipment, one clear picture." above it. Still no logo on sign-in (Ameya, 16 Dec).
  - Company picker (CompanyChooserPage): `.sd-pick`. Navy glass hero holds the bar (ShippingDesk mark in white, name, light/dark, log out)
    and the title; the three cards rise up into it. One look for all three (Siddharth 39); blue to red bar on each card, white logo plaque,
    "Last used" chip, Open button (gradient in dark).
- Logos: the plaque was 72 x 52 with 8 px padding and the img used max-h/max-w on a flex child, so tall marks were squeezed and
  clipped at the bottom. Now a fixed 132 x 64 plaque with the img at 100% x 100% object-fit: contain, so the whole logo always fits.
  A logo that fails to load (e.g. /brand/rks.png not bundled yet) falls back to the company letter instead of a broken image.
- Kept: the globe, the sign-in to picker fade (login-out), card rise, pick fade/scale, keyboard arrows, Ameya's ship, and company
  animations only after a company is picked (loadingBrand, CompanyIntro untouched).

Follow-up (20 Dec 1:33 PM IST, his words: "the shipping desk login doesnt have to follow a logo's colour, just make it professional and make sure it follows the glassy look rks and fedrex have"):
- shippingdesk.in itself (www, previews: any address that is not rks., kinetic. or fedrex.) now signs in on `data-brand='desk'`: neutral navy glass
  (#070D1C to #16306B with a soft blue glow), navy button (blue to indigo in dark), blue globe. No red, teal or amber.
- The company picker uses the same neutral navy (bar on cards navy to light blue, Open button navy, blue to indigo in dark).
- Company addresses keep their own colours on their sign-in pages.
- 1:35 PM IST, his words: "it can follow the shippong desk logo if you want just use a gradient and use the glassy looks": desk sign-in and the
  picker now take the ShippingDesk mark's colours: navy to teal hero, navy to teal button and card bars (blue to teal in dark), teal links, globe hue 14.
- 1:44 PM IST, his words: "i dont see a glass look here , you can make the whole bg gradient and add the sign in and company choosers as glass":
  one gradient now covers the whole sign-in page (globe side and form side) and the whole picker page (light: brand gradient; dark: aurora).
  The sign-in form and the company cards are frosted glass (white tint, blur, light border) with white text, glass fields and a bright
  gradient button; logo plaques stay white so logos keep their own colours.
- 1:52 PM IST, his words: "decrease glass transpecny, white just like rks's": in light mode the sign-in card and the company cards are 94% white
  with dark text and white fields (like RKS's white cards), on the same gradient. Dark mode keeps the frosted glass.
- 1:53 PM IST (his screenshot): no line along the top of the picker cards; cards taller on desktop, filling down the page
  (height clamp(340px, 100vh - 330px, 540px)).
- 2:05 PM IST, his words: "change the name to RKS Global Logistics Private limited, Kinetic international logistics private limited ... add something
  on the card so it doesnt look empty": cards show the registered names (Fedrex unchanged), a type line, and three fixed lines on what each
  workspace holds, with ticks. The Open button keeps the short name (Open RKS Global, Open Kinetic Line).
- 2:07 PM IST, his words: "i need less transparency that is less white on the cards so the backgroudn is visible but blurred": light-mode cards
  (picker and sign-in) are 62% white with a 26 px blur, so the gradient shows through blurred; card text darker for contrast.
- 2:15 PM IST, his words: "increase transparency and decrease white more": light-mode cards (picker and sign-in) are 32 to 22% white with a
  26 px blur and white text again (dark text no longer readable on that much see-through). Dark mode unchanged.
- 2:20 PM IST, his words: "increase more transparnency and decrease more white, same for the sign in": light-mode cards and the sign-in card
  now 15 to 7% white (border 28%), fields 6% white.
- 2:21 PM IST, his words: "make the sign in and the choose gradients move? so it shows moving from the translucent cards too": two soft
  blurred colour blobs (::before/::after, fixed, z -1 in an isolated stack) drift across the page in 22 s and 26 s loops; the cards' blur
  shows them moving. ShippingDesk: blue and teal; company addresses use their own colours. Transform only; still under reduce motion.
- 2:31 PM IST, his words: "make the globe feel like it belongs ... add the shipping desk logo and name on the login page, you can move the login
  card in the middle and put the globe (increased transperency) somewhere it would look nice": sign-in is now one centred column (headline +
  glass card) with the ShippingDesk logo and name top-left; the globe (TradeGlobe maxSize 760, no labels) sits faded (42%, 30% on a phone)
  half off the bottom-right corner, its edge masked into the gradient. TradeGlobe gained maxSize and pills props (defaults unchanged).
- 2:32 PM IST, his words: "DECREASE TRANSPARENCY IN THE COMPANY CHOOSER CARDS, ALSO FIX THE LOGOS ... MAKE THEM PNG SO THEY COME WITHOUT THE
  WHITE BACKGROUND": picker cards 24 to 14% white (dark 13 to 6%); no white box: new public/brand/kinetic-line-light.png (lettering white,
  arrows kept) and public/brand/fedrex-clear.png (white background removed), RKS drawn with RksGlassLogo (white R and S, red K), 48 px high.
- 2:33 PM IST, his words: "let the information on the card be real time data only 2 or 3, teus, bookings and port lanes used, make something
  like that for cfs too": SQL 2296 public.chooser_stats() (security definer, only companies the signed-in person belongs to, since 1 April;
  tests, deleted, cancelled, voided left out). RKS from ff_shipments + ff_containers, Kinetic from bookings: Bookings, TEUs, Port lanes.
  Fedrex: Job orders, In CFS now, Containers handled. Applied on live 20 Dec after the proof (supabase/migrations/2296_proof.sql); undo in
  2296_undo.sql. The fixed "what it holds" lines are gone. Locked companies show no figures.
- 2:35 PM IST, his words: "in the fedrex erp, you can make the whole logo white so it is visible on the background, just like rks": new
  public/brand/fedrex-mark-white.png; the Fedrex top bar shows it with no white tile (the side menu keeps its tile).
- 2:52 PM IST, his words: "the whole globe can stay the same, the animations on it can be normally visible like before with a glow, add more of
  those animations in the globe too": the page globe is no longer faded as a whole; TradeGlobe gained bodyAlpha (sphere, grid, land, rim drawn at
  45%) and glow (routes, moving lights and ports at full strength with a teal glow). 8 more ports and 10 more lanes (Colombo, Jeddah, Hamburg,
  Felixstowe, Busan, Los Angeles, Sydney, Mombasa) and 2 more featured routes. The beside-the-form use keeps its defaults.
- 2:53 PM IST, his words: "make the globe even more transparent but leave the lines on the globe as they are, so users can see the gradient
  through the globe": bodyAlpha now only dims the fills (halo, sphere shading, land) and is 20%; grid lines, coastlines and rim draw at full
  strength, routes and lights keep their glow.
- 2:54 PM IST, his words: "remove the logo from here, make the tiles more transparent like more than more": picker cards 9 to 3% white (dark 7 to
  2%), figure tiles 6%; the faint circle watermark in the lower half of each card removed (read as "the logo"; company logos kept).
- 2:57 PM IST, his words: "CHANGE FEDREX TO FEDREX TERMINALS" and "REMOVE SINCE 1 APRIL ON ALL CARDS": Fedrex card title and button say Fedrex
  Terminals; the "Since 1 April" line under the figures is gone (figures still count from 1 April, SQL 2296).
- 3:08 PM IST, his words: "why is it glowing differently than the others": the minor lanes were drawn thinner and dimmer. With glow (sign-in page)
  every lane, moving light, port dot and label now uses the major style. Hamburg and Felixstowe (labels overlapped Rotterdam) replaced by
  Piraeus and Algeciras.
- 3:09 PM IST, his words: "it has a yellowish tint to it, fix it i want the background to be able to be seen through the globe but mildly like the
  glass cards": no hue turn on shippingdesk.in (the 14 deg turn gave the yellow tint), the hue filter moved to the canvas only, and under the drawn
  globe sits a frosted glass disc (10 to 3% white, 14 px blur, like the cards). Fills down to 14%; the wrapper's edge mask removed so the blur works.
- 3:43 PM IST, his words: "remove the logos from the cards": no logo on the picker cards (the row keeps the lock and Last used chip); Tile and
  WarehouseMark removed.
- 3:44 PM IST, his words: "add an animation from the login screen to the company chooser, it should be noticeable": after sign-in the drawn-again
  sign-in page (ghost) keeps its card and headline lifting up 56 px, shrinking to 86% and blurring out, the globe drifting off the corner, then
  the three cards rise from 72 px lower and 90% size, unblurring, 110 ms apart (start 300 ms). About 1 s. Off under reduce motion.

## 20 Dec, 3:47 PM: "i cant see it" (sign-in to picker move)
- Cause: the picker page itself faded in from opacity 0 (class chooser-in, 300 ms delay) and the sign-in copy was drawn inside it, so the copy was invisible; a plain "Loading your companies…" screen also sat between sign-in and picker.
- Fix: App shows SignInHold (sign-in screen, button "Signed in" with a tick) while profile/companies/chooser code load right after a sign-in (authTransition.justSignedIn); LoginPage prefetches the chooser chunk; the copy is now a sibling of the page (.sd-intro-ghost); card tilts back and flies up into a blur, globe swings off, title drops in, cards rise with a small overshoot (~1.3 s). Cards drop card-rise after it plays so hover lift and the pick zoom work.
- 3:58 PM "it is very slow and weird, almost glitchy": lean version, ~0.8 s, transform + opacity only (no filter blur, rotateX or overshoot); frosted backdrop blur and moving glows off while it plays (ghost and picker cards, back on once settled); hold screen card no longer replays its rise-in.
- 4:00 PM "when we press login the screen goes white and then the transition starts" + "smoothen it out": markSignedIn is set before signIn (cleared on failure), since the session can arrive before signIn returns and App showed the white loader; moving glows share one clock (--sd-t, lib/glowClock.ts) and the globe keeps its turn across screens (TradeGlobe spin), so nothing jumps back when screens hand over.
- 4:16 PM "now it has no animation ... i need it to be normal not glitchy": 0.8 s version too faint. Now ~1.4 s, still transform + opacity only: sign-in card slides up 160px and shrinks, globe drifts and fades, sign-in fades to the picker, title drops in, cards rise 140px on a soft ease-out with a 120 ms stagger. Reduce motion (Windows "Animation effects" off): a 320 ms cross-fade instead of a cut.

## 22 Dec, 9:10 AM: yesterday's sign-in and picker come back
Sidd (main chat): "can we just keep the login and company chooser we had yesterday? this is very dull". Live on his "Put it live", 22 Dec, 9:31 AM.
- The UI v2 sign-in and picker (f431bb0, live 22 Dec 6:07 AM) are off. Both screens are drawn as in 2908c71, the last release before it:
  centred headline (without the description line, which he had asked to remove at 1:11 AM), card under that, moving glows, shadowed gradient buttons; picker cards with no company tint and no count-up.
- Kept from UI v2: the company opening (veil timings, `.chooser.handing` transitions, the 820 ms card opening), and everything inside the app.
- Kept from later work: Ameya's Subdomains v2 parts in AuthShell and LoginPage (off until VITE_SHARED_SESSION), the phone menu fix, session code.
- Files: AuthShell.tsx, CompanyChooserPage.tsx, shared-v2.css. No SQL.
- Check: built CSS of 2908c71 and of this branch compared rule by rule for every sign-in / picker selector: identical, apart from the two
  `.chooser.handing` rules above. Markup is the old one less the description line, plus Ameya's switched-off parts.

## 22 Dec, 9:41 AM: company sign-in wording and logos
Sidd: "we will obviously use the company login, not the customer login, change the logos as in the erp". Seen after Subdomains v2 was switched on.
- rks. and kinetic. say "Sign in" / "Use your username or email and password.", like fedrex. and www. Wording only: customers still sign in there as before.
- Sign-in logo = the one in that company's top bar inside the ERP, no white box: RksGlassLogo, kinetic-line-light.png, fedrex-mark-white.png
  (CompanyMark, onDark). The "Continue at" step sits on a light card and keeps the full-colour logos. No SQL.
