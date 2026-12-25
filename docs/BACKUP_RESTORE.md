# Backup and restore guide (ShippingDesk ERP)

Written in plain words. You do not need to be a developer for the first two
sections. For the database and code sections, ask a developer to sit with you,
or follow the steps one by one.

## What is backed up, and where

Every night at **2:00 AM India time**, a GitHub job copies three things to our
own AWS S3 bucket (region **ap-south-1, Mumbai**). The bucket name is in the
GitHub secret `AWS_BUCKET` (probably `shippingdesk-backups-2026`).

| What | Where in the bucket | How often |
|---|---|---|
| Uploaded files (all Supabase Storage buckets) | `storage/<bucket name>/...` (same folder layout as in the app) | Every night. Only new or changed files are copied. |
| Database (all tables and data, including logins) | `db/YYYY-MM-DD/shippingdesk-YYYY-MM-DD.dump` | A new full copy every night |
| Code (all branches and tags) | `code/YYYY-MM-DD.bundle` | A new full copy every night |

Also saved next to each database copy: `extensions.txt` (the list of database
add-ons we use), `server-version.txt`, and `contents.txt.gz` (a list of what is
inside the dump).

### How long things are kept

- **Nothing is deleted automatically.** The backup robot is not allowed to
  delete anything, and the bucket keeps old versions of any file that gets
  overwritten or deleted. So files that someone deletes in the app are still
  in the backup, and old database and code copies stay forever.
- The cost is small now (about 100 MB of files), but it grows. See the
  "Keeping the cost down" section at the end.
- Supabase also keeps its own database backups for 7 days. That is a second,
  separate safety net, but it does **not** include uploaded files.

### Check that last night worked

GitHub → the repository → **Actions** → **Nightly backup to AWS S3**. A green
tick is good. The run page shows a summary with the number of files and sizes
for each part. If a run fails, GitHub emails the repository owner.
You can run it by hand at any time: **Run workflow** button on the same page.

---

## 1. Restore one file

Easiest way, using the AWS website:

1. Sign in to the AWS console and open **S3** → your backup bucket.
   Make sure the region (top right) is **Asia Pacific (Mumbai)**.
2. Open the folder `storage/`, then the bucket the file lived in
   (for example `booking-documents`), then follow the same folders as in the app.
3. Click the file → **Download**.
4. If the file was *replaced* and you want an older version: click the file →
   **Versions** tab → pick the version by date → **Download**.
5. If the file was *deleted*: in the folder view, switch on **Show versions**.
   Deleted files appear with a "Delete marker". The older versions are still
   there, so download the one you want.
6. To put it back in the app: Supabase dashboard → **Storage** → the bucket →
   **Upload file** (use the same folder and the same file name).

## 2. Restore a whole storage bucket

Needs the AWS command line installed once (`aws`), and the backup keys
(ask the owner; they live in AWS, never in chat or email).

Replace `BUCKETNAME` and `YOUR-BACKUP-BUCKET`:

```powershell
# 1. Copy the bucket from our backup to a folder on your computer
aws s3 sync s3://YOUR-BACKUP-BUCKET/storage/BUCKETNAME ./restore/BUCKETNAME --region ap-south-1
```

Then send it back to Supabase Storage. Two ways:

- **Small bucket:** Supabase dashboard → Storage → open (or create) the bucket
  with the same name → drag the folder in.
- **Big bucket:** use Supabase's S3 connection (Supabase dashboard → Project
  Settings → Storage → S3 Connection gives you the web address and lets you
  create an access key):

```powershell
aws s3 sync ./restore/BUCKETNAME s3://BUCKETNAME --endpoint-url https://<project-ref>.storage.supabase.co/storage/v1/s3 --region ap-south-1
```

Note: if you rebuild a project from scratch, create the storage buckets first
(same names, and the same public/private setting). The database restore
(section 3) recreates the list of buckets and file records, but the file
contents come from this section.

## 3. Restore the database into a new Supabase project

You need a computer with **Postgres 17 tools** installed (`pg_restore`, `psql`;
install "PostgreSQL 17" and tick *Command Line Tools*) and the AWS command line.

**Step 1 – Make a new, empty Supabase project.**
Region Mumbai, same Postgres version (17). Wait until it is ready. From
Project Settings → Database, copy the connection string for the **Session
pooler** and put your new database password in it. Below it is written
`NEWDB`.

**Step 2 – Turn on the same add-ons (extensions).**
Open `extensions.txt` from the backup folder you are restoring. In the new
project: Database → Extensions → switch on any extension from that list that is
not already on (typical ones: `pgcrypto`, `uuid-ossp`, `pg_stat_statements`,
`pg_graphql`, `supabase_vault`). Do this before step 4.

**Step 3 – Download the backup file.**

```powershell
aws s3 ls s3://YOUR-BACKUP-BUCKET/db/ --region ap-south-1
aws s3 cp s3://YOUR-BACKUP-BUCKET/db/YYYY-MM-DD/shippingdesk-YYYY-MM-DD.dump . --region ap-south-1
```

Pick the date you want (the newest folder is normally right).

**Step 4 – Restore our tables, functions and data (the `public` part).**

```powershell
pg_restore --dbname="NEWDB" --schema=public --no-owner --clean --if-exists --single-transaction shippingdesk-YYYY-MM-DD.dump
```

**Step 5 – Restore logins and file records (the `auth` and `storage` parts).**
These areas already exist in a new Supabase project, so only their data is put in:

```powershell
pg_restore --dbname="NEWDB" --data-only --disable-triggers --schema=auth --schema=storage shippingdesk-YYYY-MM-DD.dump
```

`--disable-triggers` needs a privileged user; if Supabase refuses it, ask a
developer to add `--use-set-session-authorization` or run the restore from the
Supabase SQL editor route. A few harmless "already exists" messages are normal.
Real errors about missing tables or columns are not; stop and ask for help.

**Step 6 – Check.**
In the Supabase dashboard open the Table editor: a few tables should show real
rows. Try signing in to the app, pointed at the new project (the web address and
keys in the hosting settings must be changed to the new project's).
Then restore the files (section 2).

### Limits to know about

- **Database roles/passwords** are not in the backup (Supabase does not allow
  that). Our own tables' permissions (who can read or write) *are* saved, and
  they only use Supabase's standard roles, which a new project already has.
- **Extensions** are not installed by the backup. That is why step 2 exists.
- **Edge functions, cron jobs, auth settings** (email templates, providers),
  **secrets and project settings** are not in the database dump. They live in
  the code repository (functions, migrations) or in the dashboard. Keep a
  note of the dashboard settings somewhere safe.
- Only the `public`, `auth` and `storage` parts of the database are saved.
  That is everything the app uses. Supabase's internal schemas are recreated
  automatically by a new project.
- Login passwords are saved as safe one-way scrambles, so people keep their
  old passwords after a restore.

## 4. Restore the code from the bundle

A "bundle" is the whole code history in one file (all branches and tags).
You need Git installed.

```powershell
aws s3 cp s3://YOUR-BACKUP-BUCKET/code/YYYY-MM-DD.bundle . --region ap-south-1
git clone YYYY-MM-DD.bundle kinetic-restored
cd kinetic-restored
git branch -a
```

You now have a normal folder with the code. `main` is checked out. To see
another branch, `git checkout branch-name`. To put it on GitHub again, create
an empty repository there and run:

```powershell
git remote set-url origin https://github.com/YOUR-NAME/NEW-REPO.git
git push origin --all
git push origin --tags
```

(Only do the push when you really want to rebuild the repository.)

---

## Keeping the cost down (optional, you do this in the AWS console)

Nothing here is switched on. If the bucket gets big, add a **lifecycle rule**:
S3 → your bucket → **Management** → **Create lifecycle rule**:

- Rule name: `old-versions`; applies to all objects in the bucket.
- **Transition noncurrent versions** of objects to *Glacier Flexible
  Retrieval* after **90 days** (old copies of changed files get much cheaper,
  and can still be fetched, taking a few hours).
- Optionally **Permanently delete noncurrent versions** after 365 days if you
  are happy to lose versions older than a year.
- Add **Delete expired object delete markers** and **Delete incomplete
  multipart uploads after 7 days**.

Do not apply the rule to the current versions of files; those should stay.
Note that the nightly database dumps are new files every night (not versions),
so they are not touched by this rule. If you want fewer old dumps, add a
second rule limited to the prefixes `db/` and `code/` that moves objects to
Glacier after 90 days (and deletes after, say, 2 years).
