# Rules for Claude sessions in this repo

## Going live (Siddharth, 26 Dec 2026)

- Do not merge to `main` or deploy, even if told earlier to do it automatically. A push to `main` deploys to Vercel by itself, so do not push there either.
- Finish the work on your own branch and push that branch.
- Leave a short note for the Release & QA session, which takes the work live. Put it on your branch as `docs/release/<branch name without claude/>.md`: what changed, what was tested, and anything needed at release (SQL, edge functions, settings).
