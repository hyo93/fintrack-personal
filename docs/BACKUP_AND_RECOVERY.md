# FinTrack Personal — Backup & Recovery Guide

Your data lives **only in the browser on each device**. Clearing site data, removing the Home Screen app or losing the phone erases it. The encrypted backup file is your safety net.

## Make a backup (monthly, and before any big change)

1. **Settings → Backup & restore → Export backup**.
2. Choose a **backup passphrase** (it can be the same as your app passphrase). You need it to restore.
3. A file named `fintrack-YYYY-MM-DD-HHMM.fintrack.json` is downloaded. It is encrypted (AES-256-GCM); without the passphrase nobody can read it, including you.
4. Store copies in **two places**, for example:
   - your private GitHub repo **hyo93/fintrack-backups** (*Add file → Upload files*), and
   - a cloud drive or your computer.

FinTrack reminds you on Home when you haven't backed up for 14 days, or after 50 changes.

> Never upload backups to the **public** `fintrack-personal` repo. Its `.gitignore` blocks `*.fintrack.json`, but drag-and-drop uploads on github.com bypass it.

## Restore on a new phone or computer

1. Open the app link and **install it to the Home Screen first** (see the User Guide). Restore inside the installed app, not a Safari tab.
2. Choose **Restore from a backup** on the welcome screen.
3. Create this device's passphrase and save its recovery key.
4. Choose the backup file and enter the **backup passphrase**. Check the preview (date, record count), then confirm.

A wrong passphrase or a damaged file is rejected and nothing is written.

## Restore over existing data

**Settings → Backup & restore → Restore** replaces everything on this device. A local snapshot is taken automatically first; if it was a mistake, **Settings → Data → Local snapshots → Restore** undoes it.

## Forgot your passphrase

On the unlock screen tap **Forgot passphrase? Use recovery key**, enter the 32-character key, then choose a new passphrase. Your data stays.

If you have lost **both** the passphrase and the recovery key, the data on that device can't be decrypted by anyone. Choose **Delete all data on this device**, set up again, and restore your latest backup.

## Recovery drill (do this once)

1. Export a backup.
2. On a second browser or device, install FinTrack and restore that file.
3. Check that net worth, account balances and the latest transactions match.

If they match, your backup routine works.
