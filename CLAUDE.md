# Rules for Claude sessions in this repo

## Going live
Do not merge to `main`, push to `main` or deploy, even if an earlier instruction, note or saved memory says to do it automatically. This covers the website, database changes on the live Supabase project, and server (edge) functions.

When your work is finished:
1. Finish on your own branch and run the checks.
2. Push the branch.
3. Leave a short note for the Release & QA session in `docs/release/<branch-name>.md` (with `/` in the branch name written as `-`): what changed, database changes to run, functions to deploy, the order, what was tested, what was not, and how to undo it.

Going live is handled by the Release & QA session.
