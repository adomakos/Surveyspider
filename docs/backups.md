# Backups and restore (Phase 1)

All Phase 1 data is one file: `DATA_DIR/store.json` (on Render, `/var/data/store.json` on the `surveyspider-data` disk).

## What the server does itself
- Every save is written to a temporary file and renamed, so a crash can't leave a half-written store.
- Once a day the server copies the store to `DATA_DIR/backups/store-YYYY-MM-DD.json` and keeps the last 14
  (`BACKUP_KEEP_DAYS` changes this). These protect against a bad change or a mistaken deletion.
- They are on the same disk as the store, so they do **not** protect against losing the disk or the service.

## What the owner must confirm (not done by code)
1. **Render disk snapshots.** Render → surveyspider → Disks: confirm snapshots are listed and note how long they are kept.
2. **An off-site copy.** At least weekly, download the newest file from `/var/data/backups/` (Render Shell or SSH)
   and keep it encrypted (for example a password-protected archive) somewhere only the data controller can open.
   The file contains survey answers and account data: treat it as personal data under Ghana's Data Protection Act.
3. **A restore drill**, once before launch and then every quarter (below). Record the date and result.

## Restore drill
1. Download a backup file, for example `store-2026-11-28.json`.
2. On your computer, in this repository: `DATA_DIR=./restore-test PORT=10080 npm start` after copying the file to
   `./restore-test/store.json`.
3. Open http://localhost:10080, sign in with a test account you know is in the backup, and check that its surveys
   and responses are there. Delete `./restore-test` afterwards; never commit it.
4. To restore production: stop the service (Render → Suspend), replace `/var/data/store.json` with the backup in
   the Render Shell, then Resume. Anything saved after the backup was taken is lost.
