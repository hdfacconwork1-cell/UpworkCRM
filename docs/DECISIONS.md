# Decision log

Newest first. Each entry records the context, the decision and its consequences.

## 2026-12 · Contract management upgrade

**Two billing types, one page per contract.**
- Context: contracts need their own record. Before this, milestones and weeks sat inside the client page.
- Decision: a contract is either Hourly or Fixed price. Contract Details has four tabs: Overview, Milestones or Weekly timesheets, Financial activity, and Feedback & history. The client page lists every contract with its money totals and next expected payment.
- Consequence: the Add Contract popup stays short. Milestones and timesheets are managed on Contract Details.

**Daily hours roll up into weeks; billed weeks are frozen.**
- Decision: hours are logged per day (`timeEntries`) and rolled up into Monday–Sunday UTC weeks. Rate and weekly-limit changes are effective-dated from a Monday (`contractRates`). They re-price only weeks with no invoice or release on the ledger.
- Consequence: a billed week keeps the rate it was billed at. Fixing a billed week goes through Finance as a reversal or refund, not an edit.

**Delivery history is separate from money.**
- Decision: submission, revision, resubmission, approval and work-completed are PM records (`milestoneActivity`). Funding, release, availability and refunds come only from verified ledger events. Funding status (unfunded, partial, funded), release status (none, partial, full) and the remaining obligation are derived from the ledger.
- Consequence: recording an approval doesn't move money; it only firms up the forecast.

**Closing a contract keeps receivables.**
- Decision: Complete / End records the closure date, reason, delivered and cancelled scope, unsettled items, rating and feedback. It cancels only milestones with no submission, approval or delivery. Delivered work and logged weeks stay forecast until the ledger settles them. Ended contracts stay in the forecast for that reason.
- Consequence: a requested refund is a risk until Finance confirms it. The remaining client opportunity becomes Lost or At risk, which affects potential only and is never an accounting loss.

**Client page shows every contract's payment history, Upwork-style.**
- Context: a client's whole contract and payment history should be readable on one page.
- Decision: the Contracts tab shows a financial summary for the client, then one expandable panel per contract. Fixed-price panels list milestones with an Upwork status (Unfunded, Funded, Submitted, In review, Released, Paid, Refunded). Hourly panels list weeks (Work in progress, In review, Pending, Available, Paid). Finance roles also see each contract's verified transactions.
- Earnings are defined once: released minus refunds of released money, the same figure Finance and Reports use. The client summary is the sum of its contracts. Fees are shown separately.
- "Paid" means withdrawn to the bank. Upwork withdrawals are pooled per profile, so the CRM matches them against cleared money oldest first. This is a display status only: it posts nothing and never changes earnings.

**Paused means "not expected yet".**
- Decision: while a contract is paused, no hours can be logged from the pause date, and work not yet submitted is reported as at risk.

**Reasons on major edits.**
- Decision: changing a contract's value, rate, dates or responsible person needs a reason, and the reason is stored in the audit entry. Billing type can't change once billing items exist.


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
