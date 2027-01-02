# kr/184: clearer borders, solid sticky headers, no step numbers in Rates

**What changed:** `clear-borders.css` is loaded after `white-erp.css` and sets the lines, the edges of boxes and cards, and solid backgrounds for what stays in place while scrolling (RKS and Kinetic, light and dark). `.bk-colours` carries the booking page's colour names into the Rates panel. Step numbers removed.
**Database:** none. **Rules:** none changed. **Order:** the website only.
**Tested:** `tests/rates/colours.test.mjs`, the release suite, and the browser on laptop, phone and dark, both companies.
**Undo:** revert the merge.
