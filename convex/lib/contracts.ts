import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { fail } from "./core";
import { milestoneMoney, periodTotals, poolsOf, projectedClearAt, sign, sourceStage } from "./ledger";
import { DAY_MS, type Timing } from "./timing";

// Contract management helpers. Every money figure here is derived from the one
// verified ledger (financialEvents); nothing is stored as a second balance.

// ── Hourly: rates and weekly limits ────────────────────────────────────────

export async function ratesOf(ctx: QueryCtx, contractId: Id<"contracts">) {
  return await ctx.db
    .query("contractRates")
    .withIndex("by_contract", (q) => q.eq("contractId", contractId))
    .collect();
}

/** Rate and weekly limit in force for a week: the latest change on or before it, else the contract's base terms. */
export function termsAt(contract: Doc<"contracts">, rates: Doc<"contractRates">[], weekStart: number) {
  const r = rates.filter((x) => x.effectiveFrom <= weekStart).sort((a, b) => b.effectiveFrom - a.effectiveFrom)[0];
  return r
    ? { rateCents: r.rateCents, limitMinutes: r.weeklyLimitMinutes }
    : { rateCents: contract.hourlyRateCents ?? 0, limitMinutes: contract.weeklyLimitMinutes };
}

export function weekAmount(minutes: number, rateCents: number, limitMinutes?: number) {
  const billableMinutes = limitMinutes !== undefined ? Math.min(minutes, limitMinutes) : minutes;
  return { billableMinutes, amountCents: Math.round((billableMinutes / 60) * rateCents) };
}

// ── Ledger-derived states ──────────────────────────────────────────────────

const net = (events: Doc<"financialEvents">[], kind: Doc<"financialEvents">["kind"]) =>
  events.filter((e) => e.kind === kind).reduce((s, e) => s + sign(e) * e.amountCents, 0);

/** Releases still holding money in "pending", per release, from the contract's events. */
function pendingByRelease(ledger: Doc<"financialEvents">[]) {
  const out = new Map<Id<"financialEvents">, number>();
  for (const e of ledger) {
    if (e.kind !== "released" || e.reversesId || ledger.some((r) => r.reversesId === e._id)) continue;
    const used = ledger
      .filter((x) => x.relatedEventId === e._id)
      .reduce((s, x) => s + (x.fromStage === "pending" ? x.amountCents : x.toStage === "pending" ? -x.amountCents : 0), 0);
    out.set(e._id, e.amountCents - used);
  }
  return out;
}

/**
 * Withdrawals are pooled per Upwork profile, so no event says which contract's
 * money went to the bank. "Paid" is derived by matching the profile's total
 * withdrawals against cleared money oldest first (opening balance first).
 * Display only: it posts nothing and never changes earnings.
 */
export type PaidOut = Map<Id<"financialEvents">, number>; // release id → cents withdrawn

export function paidOutByRelease(profileEvents: Doc<"financialEvents">[]): PaidOut {
  const reversed = new Set(profileEvents.filter((e) => e.reversesId).map((e) => e.reversesId!));
  let withdrawn = net(profileEvents, "withdrawal");
  const inflows = profileEvents
    .filter((e) => !e.reversesId && !reversed.has(e._id) && (e.kind === "cleared" || (e.kind === "opening_balance" && e.toStage === "available")))
    .sort((a, b) => (a.kind === "opening_balance" ? -1 : 0) - (b.kind === "opening_balance" ? -1 : 0) || a.effectiveAt - b.effectiveAt || a.postedAt - b.postedAt);
  const out: PaidOut = new Map();
  for (const e of inflows) {
    if (withdrawn <= 0) break;
    const take = Math.min(withdrawn, e.amountCents);
    withdrawn -= take;
    if (e.kind === "cleared" && e.relatedEventId) out.set(e.relatedEventId, (out.get(e.relatedEventId) ?? 0) + take);
  }
  return out;
}

export async function profilePaidOut(ctx: QueryCtx, profileId: Id<"upworkProfiles">) {
  return paidOutByRelease(await ctx.db.query("financialEvents").withIndex("by_profile", (q) => q.eq("profileId", profileId)).collect());
}

const paidFor = (releases: Doc<"financialEvents">[], paid?: PaidOut) =>
  paid ? releases.filter((e) => e.kind === "released" && !e.reversesId).reduce((s, e) => s + (paid.get(e._id) ?? 0), 0) : 0;

/** Upwork's hourly cycle: work in progress → in review → pending → available → paid. */
export type WeekStatus = "draft" | "logged" | "in_review" | "pending" | "available" | "paid";

/** Week status is separate from contract status and comes from verified events. */
export function weekState(w: Doc<"hourlyWeeks">, ledger: Doc<"financialEvents">[], now: number, t: Timing, paid?: PaidOut) {
  const mine = ledger.filter((e) => e.hourlyWeekId === w._id);
  const invoiced = net(mine, "hourly_invoiced");
  const released = net(mine, "released");
  const releaseIds = new Set(mine.filter((e) => e.kind === "released" && !e.reversesId).map((e) => e._id));
  const cleared = ledger.filter((e) => e.kind === "cleared" && e.relatedEventId && releaseIds.has(e.relatedEventId)).reduce((s, e) => s + sign(e) * e.amountCents, 0);
  const lastRelease = mine.filter((e) => e.kind === "released" && !e.reversesId).reduce((m, e) => Math.max(m, e.effectiveAt), 0);
  const paidCents = Math.min(cleared, paidFor(mine, paid));
  const status: WeekStatus =
    released > 0 && cleared >= released ? (paidCents >= cleared ? "paid" : "available") : released > 0 ? "pending" : invoiced > 0 ? "in_review" : w.weekStart + 7 * DAY_MS <= now ? "logged" : "draft";
  return {
    status,
    billed: invoiced > 0 || released > 0, // locked: entries and rate are frozen
    invoicedCents: invoiced,
    releasedCents: released,
    clearedCents: cleared,
    paidCents,
    expectedAvailableAt: lastRelease ? projectedClearAt(lastRelease, t) : w.weekStart + t.hourlyDays * DAY_MS,
    expectedIsActual: Boolean(lastRelease),
    refs: mine.filter((e) => e.sourceRef).map((e) => e.sourceRef!),
  };
}

export type FundingStatus = "unfunded" | "partial" | "funded";

/** Upwork-style milestone status: the furthest stage the money has reached. */
export type MilestoneStatus = "cancelled" | "unfunded" | "funded" | "submitted" | "in_review" | "released" | "paid" | "refunded";

export function milestoneState(m: Doc<"milestones">, ledger: Doc<"financialEvents">[], paid?: PaidOut) {
  const mine = ledger.filter((e) => e.milestoneId === m._id);
  const money = milestoneMoney(mine);
  const pending = pendingByRelease(ledger);
  const pendingCents = mine.filter((e) => e.kind === "released").reduce((s, e) => s + (pending.get(e._id) ?? 0), 0);
  const refunded = net(mine, "refund");
  const funding: FundingStatus = money.fundedCents <= 0 ? "unfunded" : money.fundedCents < m.amountCents ? "partial" : "funded";
  // What actually cleared for this milestone's releases (fees never reach "available").
  const releaseIds = new Set(mine.filter((e) => e.kind === "released" && !e.reversesId).map((e) => e._id));
  const cleared = ledger.filter((e) => e.kind === "cleared" && e.relatedEventId && releaseIds.has(e.relatedEventId)).reduce((s, e) => s + sign(e) * e.amountCents, 0);
  const refundedFromAvailable = mine.filter((e) => e.kind === "refund").reduce((s, e) => s + (sourceStage(e) === "available" ? sign(e) * e.amountCents : 0), 0);
  const available = Math.max(0, cleared - refundedFromAvailable);
  const paidCents = Math.min(available, paidFor(mine, paid));
  const status: MilestoneStatus = m.cancelledAt
    ? "cancelled"
    : refunded > 0 && refunded >= money.releasedCents
      ? "refunded"
      : money.releasedCents > 0
        ? paidCents > 0 && paidCents >= available && pendingCents === 0 && money.releasedCents >= m.amountCents
          ? "paid"
          : "released"
        : money.inReviewCents > 0
          ? "in_review"
          : m.submittedAt || m.approvedAt
            ? "submitted"
            : money.fundedCents > 0
              ? "funded"
              : "unfunded";
  return {
    status,
    funding,
    fundedCents: money.fundedCents,
    inEscrowCents: money.inEscrowCents,
    inReviewCents: money.inReviewCents,
    releasedCents: money.releasedCents,
    release: money.releasedCents <= 0 ? ("none" as const) : money.releasedCents < m.amountCents ? ("partial" as const) : ("full" as const),
    pendingCents,
    availableCents: available - paidCents, // still in the Upwork balance
    paidCents, // withdrawn to bank (matched oldest first)
    refundedCents: refunded,
    remainingCents: Math.max(0, m.amountCents - money.releasedCents), // financial obligation still open
    lastReleaseAt: money.lastReleaseAt,
  };
}

/** One summary per contract, all from the ledger. "Released" is derived, never a bucket. */
export function contractMoney(ledger: Doc<"financialEvents">[], paid?: PaidOut) {
  const t = periodTotals(ledger);
  const pools = poolsOf(ledger);
  const earned = t.releasedCents - t.refundedAfterReleaseCents;
  const paidOut = paidFor(ledger, paid);
  return {
    // Earnings, exactly as Finance and Reports count them: released − refunds of earned money.
    earnedCents: earned,
    paidOutCents: paidOut,
    availableCents: Math.max(0, pools.available - paidOut), // contract-linked available, less its share of withdrawals
    fundedCents: t.fundedCents,
    inEscrowCents: pools.escrow,
    inReviewCents: pools.review,
    releasedCents: t.releasedCents,
    pendingCents: pools.pending,
    clearedCents: t.newlyAvailableCents,
    refundedCents: t.refundedCents,
    feesCents: t.expenses.service_fee + t.expenses.vat,
    netCents: t.netEarningsCents,
    billedCents: net(ledger, "hourly_invoiced"),
  };
}

// ── Timesheet rollup ───────────────────────────────────────────────────────

async function contractLedger(ctx: QueryCtx, contractId: Id<"contracts">) {
  return await ctx.db
    .query("financialEvents")
    .withIndex("by_contract", (q) => q.eq("contractId", contractId))
    .collect();
}

export async function weekRow(ctx: QueryCtx, contractId: Id<"contracts">, weekStart: number) {
  return (
    await ctx.db
      .query("hourlyWeeks")
      .withIndex("by_contract", (q) => q.eq("contractId", contractId).eq("weekStart", weekStart))
      .collect()
  )[0];
}

/**
 * Billed weeks are frozen: their hours and rate can't change any more.
 * The Owner may still correct them; returns true when that lock was overridden.
 */
export async function assertWeekEditable(ctx: QueryCtx, contractId: Id<"contracts">, weekStart: number, isOwner = false) {
  const w = await weekRow(ctx, contractId, weekStart);
  if (!w) return false;
  const ledger = await contractLedger(ctx, contractId);
  const live = ledger.filter((e) => e.hourlyWeekId === w._id && (e.kind === "hourly_invoiced" || e.kind === "released"));
  if (live.reduce((s, e) => s + sign(e) * e.amountCents, 0) > 0) {
    if (isOwner) return true;
    fail("That week is already billed on Upwork, so its hours are locked. Reverse the ledger event first if it was wrong.");
  }
  return false;
}

/** Recompute one week from its daily entries at the terms in force for that week. */
export async function rollupWeek(ctx: MutationCtx, contract: Doc<"contracts">, weekStart: number, by: Id<"users">) {
  const entries = await ctx.db
    .query("timeEntries")
    .withIndex("by_contract_week", (q) => q.eq("contractId", contract._id).eq("weekStart", weekStart))
    .collect();
  const minutes = entries.reduce((s, e) => s + e.minutes, 0);
  const terms = termsAt(contract, await ratesOf(ctx, contract._id), weekStart);
  const { billableMinutes, amountCents } = weekAmount(minutes, terms.rateCents, terms.limitMinutes);
  const existing = await weekRow(ctx, contract._id, weekStart);
  const fields = { minutes, billableMinutes, limitMinutes: terms.limitMinutes, rateCents: terms.rateCents, amountCents, loggedBy: by };
  if (existing) {
    const ledger = await contractLedger(ctx, contract._id);
    if (minutes === 0 && !ledger.some((e) => e.hourlyWeekId === existing._id)) {
      await ctx.db.delete(existing._id);
      return null;
    }
    await ctx.db.patch(existing._id, fields);
    return existing._id;
  }
  if (minutes === 0) return null;
  return await ctx.db.insert("hourlyWeeks", { contractId: contract._id, weekStart, ...fields });
}
