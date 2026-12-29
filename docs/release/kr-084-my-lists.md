# kr/084 My page: a person's own lists (RKS, Kinetic and Fedrex)

**What changed.** My page opens with Lists. **Sales** holds as many lists of customers as the person makes (name and colour). A customer has a contact, phone, mail, important lanes, last call, next call and a history of calls and notes; "To call today" gathers the calls due from all lists. **Tracker** holds sheets: Import Excel makes one sheet per sheet of the file, every cell can be typed over, rows and columns added, and each sheet taken back as Excel. Deleted lists can be undone.

Notes, My tasks by deadline, My table and Mail lists are gone from My page. Morning summary, Weekly check, My saved views, Saved links and Quick booking stay. What was typed in the old cards stays in the database.

**Who sees a list.** Only the person who made it, at every company they open. Not Admins, not the portals.

**Database.** `4045_my_lists.sql` first, then the website. Undo: `4045_undo.sql` (refused while anybody has a list).

**Functions.** None.

**Tested on local copies.** `tests/mylists/sheets.test.mjs`, `tests/mylists/my-lists-db.sql` (owner only, other staff, Admin, portal, no login), undo and run again, the whole walk at RKS, the same lists at Kinetic and Fedrex, a staff login sees none of them, phone width, dark look, type check, lint, build.
