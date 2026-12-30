# kr/100 My page: one set of lists for two people, and several people per customer (RKS, Kinetic and Fedrex)

**What changed.** Siddharth and Capt. Khurana work in the same Sales and Tracker lists. What either adds, changes or deletes, both have, within 30 seconds and without a reload. Each person keeps their own Last called, Last texted, Next call, history and Remarks. Capt. Khurana reads Siddharth's remarks (the words, with no day and no "call" or "text"); Siddharth does not see Capt. Khurana's. In a Tracker sheet the columns named like Remarks, Last called, Last texted or Next call follow the same rule and carry a small lock.

A customer in Sales has as many people as needed: name, designation, phone, mail and the state of the office. "I texted" stands beside "I called" and "Note". My page is on the simple view too, with the lists only: before this, Capt. Khurana's own view had no My page.

**Added 30 Dec.** A customer has as many office addresses as needed. "Remark only" stands first on the card: a remark that does not count as a call. Import Excel reads the sheets apart: a sheet with a company and a contact, phone or mail column becomes a list in Sales (rows without a company are more people of the customer above; other columns are kept on the card), every other sheet goes to Master Tracker, the new name of Tracker. Sales and Master Tracker stand side by side over the full width of My page, each list one press away.

**Who sees a list.** The two people of a pair (table `my_list_pairs`, not reachable from the website). Everybody else: only their own lists, as before.

**Database.** `4053_shared_lists.sql` first, then the website. Undo: `4053_undo.sql` (refused once a second person or a second contact has written something; to stop the sharing alone, delete the two rows of `my_list_pairs`).

**Functions.** None.

**Tested on local copies.** `tests/mylists/shared-lists-db.sql`, `tests/mylists/my-lists-db.sql`, undo and run again, both people side by side at RKS and Kinetic, another Admin, a suspended login, no login, a page left open from before, 8,000 rows, phone width, type check, lint, build.
