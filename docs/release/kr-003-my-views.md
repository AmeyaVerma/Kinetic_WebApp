# kr/003-my-views

- What: Save view on every list screen; My Views in the top bar, pinned in the side menu, and in Ctrl+K. Each view shows how many it holds. Seen by its maker only, in the company it was made in. Not in Fedrex.
- The old button "Save this view" on the booking lists is now called "Set as my default"; it works as before.
- Database: `4000_my_views.sql`, before the website. Without it the screens show nothing of My Views.
- Check: `tests/views/my-views-db.sh <local copy>`; save a view, open it, rename, move, delete.
- Roll back: the website of before, then `4000_undo.sql` (the rows stay in `my_views_kept_4000`).
