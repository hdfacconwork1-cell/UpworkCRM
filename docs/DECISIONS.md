# Decision log

Newest first. Each entry records the context, the decision and its consequences.

## 2026-12 · PM Workspace addition

**One page over the existing records.**
- Context: PMs need one daily view of clients, projects, deadlines, blockers and editors.
- Decision: `/pm` reads the existing client, project and deliverable records. It adds only PM-owned fields to projects: next action and its due date, plus timestamps for "waiting since" and "completed at".
- Consequence: each change made from the page is one audited `project.*` event with before and after values. Ticking off a next action clears the field, but its text stays in the history.

**Stages and priorities follow the handoff's wording.**
- Decision: added two new stages, *Planning* and *On hold*. Existing stages now display as PM, Waiting on client, In production, Feedback, In revision and Completed. Stored priority values are unchanged and display as High (urgent), Medium (high) and Low (normal).
- Consequence: no data migration was needed.

**Access.**
- Decision: PMs see their own work by default, and can filter only within the profiles they're scoped to. Owner, BUH and Admin see every PM; Admin can view but not edit. Editors keep the Projects board and can't open this page.

**Date range.**
- Decision: completed work is filtered by completion date. Open work is shown if it's due by the end of the range. Overdue and undated work always shows, because it still needs doing.

## 2026-12 · Phase 6: platform hardening

**Timing rules are versioned data.**
- Context: Upwork's review, hold and hourly timings drive every forecast, and Upwork can change them.
- Decision: the timings live in `timingRules`, with an effective date and a required reason. Versions are never edited or backdated; a version scheduled for the future can be withdrawn. Forecasts use the version in force now. Confirmed ledger events always override a forecast.
- Consequence: a rule change is one audited row, and the history shows which rules applied when.

**Denied-action logging.**
- Context: a refused request throws an error, which rolls back the mutation, so the server can't log the refusal in the same transaction.
- Decision: the client reports refusals and blocked page visits to `security.reportDenied`. The actor comes from the session, the label is sanitised, and reports are throttled to one per label per minute.
- Consequence: Admins get an alert from the reports. An attacker who skips the UI can still avoid the log, but they still can't do the action: enforcement is server-side either way.

**Sensitive changes end sessions.**
- Decision: a PIN change, a PIN reset or a suspension revokes the user's other sessions. **Log out all** is available from My Account and from the Users page.

**Two backup paths.**
- Decision: `npx convex export` is the authoritative backup and restore path. The in-app Owner snapshot is secret-free JSON for review and is audited when downloaded.
- Consequence: a restore needs CLI access to Convex, which is acceptable for a demo build.

**CI gates production.**
- Decision: the workflow that merges `dev` into `main` now runs the type-check, the tests and a build first.
- Consequence: a red build never reaches Vercel production.

## 2026-11 · Phase 5: reporting

- Credit for a sale goes to the original seller (`bid.bidderId` or `client.sellerId`), not to whoever is assigned to the profile now. Releases on a client's first contract credit the seller. Releases on later contracts count as the PM's recurring revenue.
- Each figure has a fixed date basis: bids by submitted date, clients by conversion date, earnings by release date. Each report shows its basis.
- Alerts are computed live per role, so they clear themselves and are never duplicated.

## 2026-11 · Phase 4: verified ledger

- Money is stored as integer cents in an append-only `financialEvents` journal, and balances are rebuilt by replaying it. Corrections are reversal events, never edits.
- No balance stage may go negative, checked per milestone, per hourly contract and per profile.
- CSV rows are staged and must be approved before they affect balances. Upwork reference IDs are unique per profile.

## 2026-11 · Phase 3: delivery

- A forecast's reliability comes from the PM's readiness and target date. Work that is at risk is reported separately and never counted as "expected".

## 2026-11 · Phases 1–2: foundation and sales

- **No external auth provider.** The demo runs on Vercel's free plan, so it uses a named-user picker with a per-user salted 6-digit PIN and server-side sessions. Every Convex function takes a session token, and capabilities are checked server-side.
- **Profile visibility.** The agency-wide roles (Owner, BUH, Admin, Finance) see all profiles. Everyone else sees only the profiles they are currently assigned to. Assignments are effective-dated, so past attribution never changes.
- **Fictional data only.** The repo is public, so the data is fictional and no credentials are stored.
