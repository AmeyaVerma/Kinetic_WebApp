# kr/004-doc-drop

- What: Doc Drop on Home, RKS and Kinetic. Drop one or many files; each is read in the browser, its type and booking worked out, and filed in the right place on the booking. Not in Fedrex.
- It files by itself only when both the type and the booking are sure: by the file name, then the text, then who issued it; a number counts only beside its own label. Otherwise it asks, with the choices marked on the page, and files nothing before the answer. Two bookings can both be ticked.
- It never makes an invoice or a draft. A purchase invoice is kept as a file in the purchase list.
- On an NVOCC booking it asks first for BL, BL draft, DO and CAN, because the customer sees those on the portal.
- Empty booking fields are filled as the BL reader does. New: the line's Master BL also fills an NVOCC booking's empty fields, from Doc Drop and from the booking's own upload; a scan fills nothing. Before and after are kept (`nv_bl_fills`).
- Undo on the row for 2 minutes. Every filing is written down (`doc_drops`): who, when, by itself or picked. The booking's files show "Auto-filed".
- Who: everyone in both companies, tick "Doc Drop on Home". Off for Dhananjay at RKS, and for Capt. Khurana in both (his MD view has its own tick on Permissions).
- Database: `4001_doc_drop.sql`, before the website, after 4000.
- Check: `node tests/documents/drop.test.mjs`, `tests/documents/drop-db.sh <local copy>`; on live drop one real MBL and undo it.
- Roll back: the website of before, then `4001_undo.sql`. Files that were filed stay; both records stay as `doc_drops_kept_4001` and `nv_bl_fills_kept_4001`.
