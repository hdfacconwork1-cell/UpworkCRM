import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { profileScope, type Viewer } from "./core";
import { isAgencyWide } from "./delivery";
import { sign } from "./ledger";
import { netConnects } from "./sales";
import { DAY_MS } from "./timing";

// Sales KPIs (SRS §6.3). Each metric states its date basis:
//   bids → submitted date · clients → conversion date · earnings → Upwork release date.
// Attribution is the immutable original seller (bid.bidderId / client.sellerId),
// never the profile's current assignee.

export const DEFAULT_DAILY_BIDS = 10;

const VIEWED = new Set(["viewed", "client_replied", "interviewed", "hired", "not_hired"]);
const REPLIED = new Set(["client_replied", "interviewed", "hired"]);
const INTERVIEWED = new Set(["interviewed", "hired"]);

export type Funnel = { bids: number; connects: number; viewed: number; replied: number; interviews: number; hires: number };

export function funnel(bids: Doc<"bids">[]): Funnel {
  const f = { bids: 0, connects: 0, viewed: 0, replied: 0, interviews: 0, hires: 0 };
  for (const b of bids) {
    f.bids++;
    f.connects += netConnects(b);
    if (VIEWED.has(b.proposalStatus)) f.viewed++;
    if (REPLIED.has(b.proposalStatus) || b.leadId) f.replied++;
    if (INTERVIEWED.has(b.proposalStatus)) f.interviews++;
    if (b.proposalStatus === "hired") f.hires++;
  }
  return f;
}

export const ratio = (n: number, d: number) => (d > 0 ? n / d : undefined);

/** May this viewer see every bidder, or only themselves? */
export function seesAllSellers(viewer: Viewer) {
  return isAgencyWide(viewer);
}

/** Client conversion time = when the client record was created from the won lead. */
export const convertedAt = (c: Doc<"clients">) => c._creationTime;

/** First-contract value: fixed agreed value, else the hourly first-month estimate (owner policy, §6.3). */
export function salesValue(first: Doc<"contracts"> | undefined) {
  if (!first) return 0;
  return first.billing === "fixed" ? (first.agreedValueCents ?? 0) : (first.expectedThisMonthCents ?? 0);
}

export type ClientCredit = {
  client: Doc<"clients">;
  firstContractId?: Id<"contracts">;
  salesValueCents: number;
  sellerReleasedCents: number; // releases on the first contract → seller credit
  recurringReleasedCents: number; // releases on later contracts → PM recurring credit
};

/** Releases in [from, to] for a client, split between seller and PM credit so nothing is credited twice. */
export async function clientCredit(ctx: QueryCtx, client: Doc<"clients">, from: number, to: number): Promise<ClientCredit> {
  const contracts = (await ctx.db.query("contracts").withIndex("by_client", (q) => q.eq("clientId", client._id)).collect()).sort(
    (a, b) => a.startAt - b.startAt || a._creationTime - b._creationTime,
  );
  const first = contracts[0];
  const events = await ctx.db
    .query("financialEvents")
    .withIndex("by_client", (q) => q.eq("clientId", client._id).gte("effectiveAt", from).lte("effectiveAt", to))
    .collect();
  let seller = 0;
  let recurring = 0;
  for (const e of events) {
    const amt = sign(e) * e.amountCents;
    const earned = e.kind === "released" ? amt : e.kind === "refund" && ["pending", "available"].includes((e.reversesId ? e.toStage : e.fromStage) ?? "") ? -amt : 0;
    if (!earned) continue;
    if (!e.contractId || e.contractId === first?._id) seller += earned;
    else recurring += earned;
  }
  return { client, firstContractId: first?._id, salesValueCents: salesValue(first), sellerReleasedCents: seller, recurringReleasedCents: recurring };
}

// ── Targets ─────────────────────────────────────────────────────────────────

/** Target for [from, to] from effective-dated rows: daily values sum per day; monthly values prorate by day. */
export function targetFor(rows: Doc<"targets">[], from: number, to: number) {
  if (!rows.length) return undefined;
  let total = 0;
  let any = false;
  for (let day = from; day <= to; day += DAY_MS) {
    const active = rows.find((r) => r.effectiveFrom <= day && (!r.effectiveTo || r.effectiveTo >= day));
    if (!active) continue;
    any = true;
    if (active.period === "daily") total += active.value;
    else {
      const d = new Date(day);
      const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      total += active.value / days;
    }
  }
  return any ? Math.round(total) : undefined;
}

export async function userTargets(ctx: QueryCtx, userId: Id<"users">) {
  return ctx.db.query("targets").withIndex("by_user", (q) => q.eq("userId", userId)).collect();
}

/** Daily bid target active today for a user (falls back to the agency default). */
export async function dailyBidTarget(ctx: QueryCtx, userId: Id<"users">, day: number) {
  const rows = (await userTargets(ctx, userId)).filter((r) => r.metric === "bids");
  return targetFor(rows, day, day) ?? DEFAULT_DAILY_BIDS;
}

// ── Scope ───────────────────────────────────────────────────────────────────

export async function visibleProfiles(ctx: QueryCtx, viewer: Viewer) {
  const scope = await profileScope(ctx, viewer.user);
  return (await ctx.db.query("upworkProfiles").collect()).filter((p) => scope === "all" || scope.has(p._id));
}

export function dayRange(from: number, to: number) {
  const days: number[] = [];
  for (let d = from; d <= to && days.length < 400; d += DAY_MS) days.push(d);
  return days;
}
