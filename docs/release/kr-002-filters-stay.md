# kr/002-filters-stay

- What: filters, tabs, search and sort of every list are kept for Back, Forward and reload (lib/backState.ts, sessionStorage, this browser tab only). A list opened from the menu starts fresh.
- Database, functions, settings: none.
- Check: `node tests/back/back-state.test.mjs`; type in a list, open a record, go Back.
- Roll back: the website of before.
