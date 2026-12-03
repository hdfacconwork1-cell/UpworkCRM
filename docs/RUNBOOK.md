# Runbook

This runbook is for the person who operates the demo deployment. Commands run from the repository root on a trusted machine. Never paste deploy keys, PINs or data exports into the repo, issues or chat.

## 1. Release flow

1. Commit to `dev` and push.
2. GitHub Actions runs **Verify and merge dev into main**:
   - `npm ci`
   - `npm run typecheck`
   - `npm test`
   - `next build`, with a placeholder Convex URL
3. If any step fails, nothing is merged and production is untouched. Fix the problem and push again.
4. On success the workflow merges `dev` into `main`. Vercel then builds `main`, using `CONVEX_DEPLOY_KEY` from its **Production** environment variables. That build deploys the Convex functions and the site.
5. Smoke-test production after each release:
   - Sign in.
   - Open Overview, Finance and Settings.
   - Check that the bell's alerts load.

**Schema changes.** A schema change must be compatible with the existing production data, or `convex deploy` fails and the previous version stays live. Add fields as `v.optional(...)` first and backfill them later.

**Rolling back.**
- Site: in Vercel, use **Instant Rollback** to the previous deployment.
- Functions: revert the commit on `dev` and push. The next deploy restores the previous functions.
- Data is never rolled back automatically. See section 2.

## 2. Backup and restore

### Full backup (authoritative)

```bash
npx convex export --prod --path backups/upwork-crm-$(date +%F).zip
```

- `backups/` is not tracked. Keep the ZIP off the repo, in encrypted storage with restricted access.
- Take a backup before any release that changes the schema or migrates data, and at least weekly.

### Restore

1. Restore into a scratch deployment first to check the export:
   ```bash
   npx convex import --deployment <scratch-deployment> backups/upwork-crm-YYYY-MM-DD.zip
   ```
2. Open the scratch app and check counts, recent ledger events and a few clients.
3. Restore into production. This **replaces every table**:
   ```bash
   npx convex import --prod --replace-all backups/upwork-crm-YYYY-MM-DD.zip
   ```
4. After the restore, everyone signs in again. Sessions in the export may have expired.
5. Record the restore in the decision log: the date, the reason and the backup used.

### In-app snapshot

In-app path: **Settings → Backup & restore → Download snapshot**. Only the Owner can use it.

- It is a JSON copy of the business records, for offline review.
- It deliberately leaves out PIN hashes and sessions, so it is **not** a full-fidelity restore source. Use the ZIP export to restore.
- Each download is recorded in the audit trail as `backup.exported`.

## 3. Incidents

| Situation | Action |
|---|---|
| Someone forgot their PIN | An Owner or Admin opens **Users & Team → Reset PIN**. This ends that user's sessions. |
| Lost or shared device | **Users & Team → Access → End all sessions**. Then reset the PIN. |
| A user is locked out (5 wrong PINs) | Wait 15 minutes, or reset the PIN. Check **Access** for repeated failures. |
| "Refused actions" alert | Open **Audit** (filter: *Refused actions*) and review who was refused and where. Repeated refusals from one person may be a training issue or probing. Suspend the user if in doubt. |
| Every Owner is locked out | Use the Convex dashboard (Data → `users`) to clear `lockedUntil` on an Owner row, then sign in. Log the reason. |
| Deploy key leaked | Revoke it in Convex (Settings → Deploy keys), create a new one and update `CONVEX_DEPLOY_KEY` in Vercel. Then redeploy. |
| Upwork changes its payment timing | **Settings → Upwork timing rules**: publish a new version with an effective date and a reason that links to Upwork's notice. Old versions are kept. |
| A wrong financial event was posted | Don't edit or delete it. Use **Reverse** in Transactions and post the correct event. |

## 4. Staging UAT checklist

Run these checks on a non-production deployment that has the demo team loaded. Each line should behave as described.

- **Sign-in:** a wrong PIN shows the attempts left, and the fifth wrong PIN locks the account. **My Account** lists the session and its device.
- **Roles:**
  - An editor visiting `/finance` sees "No access", and the visit appears under **Audit → Refused actions**.
  - A bidder sees only their assigned profiles.
- **Sales:**
  - Create a bid, then a lead.
  - Log a follow-up, mark the lead won and convert it to a client.
- **Delivery:**
  - Add a fixed contract with a milestone and a PM date.
  - The forecast equals PM date + review days + hold days, using the days set in **Settings**.
- **Ledger:**
  - Post funded → submitted → released (with a fee) → cleared → withdrawal.
  - Balances match each step.
  - Reverse one event.
  - Import a CSV, approve the matched rows and reject a duplicate.
- **PM Workspace:**
  - A PM sees only their own projects by default.
  - Update a row's stage, deadline, editor and next action. The change appears in Audit with before and after values.
  - Tick a next action off in Today's Priorities.
  - "Mark waiting on client" moves the row into the Waiting tab.
  - Owner can switch between PMs; an editor can't open `/pm`.
- **Contracts:**
  - Add an hourly contract with a weekly limit. Log hours on three days of one week; the week total is capped at the limit.
  - Record an invoice for that week, then change the rate from the same week. The billed week keeps its old rate, and later weeks use the new one.
  - On a fixed contract, add two milestones. Partly fund one, then submit it, log a revision, resubmit and record approval. Release it in two parts. The other milestone is unchanged.
  - Pause the contract: hours from today are refused, and unsubmitted work shows as at risk. Resume it.
  - End a contract early with a rating and "At risk". Submitted work stays receivable, and the unstarted milestone is cancelled.
  - The client page's contract totals add up to the Finance dashboard when filtered by that client.
- **Reporting:** the bidder dashboard credits the original seller, and targets show against actuals.
- **Settings:**
  - Change a timing rule effective today. The client forecasts move accordingly.
  - The change appears in **Audit** with before and after values.
- **Account:**
  - Change your own PIN. Your other browser is signed out.
  - **Log out all** signs out every session.
- **Backup:** the Owner downloads a snapshot. It contains no `pinHash` or `tokenHash`.

## 5. Monitoring after release

- Watch Vercel's deployment logs and the Convex dashboard **Logs** for function errors during the first hour.
- In the app, the Owner and Admins watch the bell. It raises alerts for lockouts, refused actions, unreconciled CSV rows, open refunds and stale forecasts.
