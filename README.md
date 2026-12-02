# Upwork CRM

Internal CRM for a video-editing agency that sells on Upwork. It covers bids, leads, clients and contracts, production delivery, a verified financial ledger, and management reporting. It is a demo build and contains fictional data only.

**Stack:** Next.js (App Router) on Vercel, with [Convex](https://convex.dev) for the database and server functions. All business rules and permission checks run in `convex/`. The UI only hides controls; the server is what enforces access.

## Getting started

```bash
npm ci
npx convex dev          # first run links a Convex dev deployment and writes .env.local
npm run dev             # http://localhost:3000
```

On first visit the app asks you to create the Owner (name plus 6-digit PIN). As the Owner, go to **Users & Team** and click **Load demo team** to add fictional people and profiles. Their PINs are set on the same page.

| Command | What it does |
|---|---|
| `npm run typecheck` | Type-checks the app and the Convex functions |
| `npm test` | Runs the Vitest suite (`convex-test`, in-memory backend) |
| `npm run build` | Builds the Next.js production bundle |

## Layout

| Path | Contents |
|---|---|
| `convex/schema.ts` | Tables and indexes |
| `convex/lib/` | Shared rules: permissions, ledger maths, forecasts, timing, reporting |
| `convex/*.ts` | Queries and mutations, one module per area |
| `app/` | One folder per screen; each page shows its SRS screen ID |
| `components/` | Shared UI and per-area modals |
| `tests/` | Behaviour tests per phase |
| `docs/RUNBOOK.md` | Deploy, backup/restore, incidents, UAT checklist |
| `docs/DECISIONS.md` | Decision log |

## Deploying

Pushing to `dev` runs **Verify and merge dev into main**. That workflow type-checks, tests and builds the app, then merges into `main` only if every step passed. Vercel builds `main` with `npx convex deploy --cmd 'npm run build'`, which deploys the Convex functions and the site together. See `docs/RUNBOOK.md`.

## Security notes

- Sign-in is a per-user 6-digit PIN, stored as a salted hash. Five wrong PINs lock the account for 15 minutes. Sessions last 12 hours and are stored only as token hashes.
- The app never stores Upwork credentials. Upwork data enters through CSV export and import.
- This repository is public. Never commit `.env*` files, deploy keys, data exports or real client data.
