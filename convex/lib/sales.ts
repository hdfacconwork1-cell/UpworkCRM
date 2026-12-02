import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { fail, profileScope, type Viewer } from "./core";

// Net Connects = base + boosted − confirmed refunds − confirmed credits (SRS §4.5).
// An "outbid" boost status alone never implies a refund.
export function netConnects(b: {
  baseConnects: number;
  boostedConnects: number;
  refundedConnects: number;
  creditedConnects: number;
}) {
  return b.baseConnects + b.boostedConnects - b.refundedConnects - b.creditedConnects;
}

export function validateConnects(b: {
  baseConnects: number;
  boostedConnects: number;
  refundedConnects: number;
  creditedConnects: number;
}) {
  for (const [label, n] of [
    ["Base Connects", b.baseConnects],
    ["Boosted Connects", b.boostedConnects],
    ["Refunded Connects", b.refundedConnects],
    ["Credited Connects", b.creditedConnects],
  ] as const) {
    if (!Number.isInteger(n) || n < 0) fail(`${label} must be a whole number, 0 or more.`);
  }
  if (b.refundedConnects + b.creditedConnects > b.baseConnects + b.boostedConnects) {
    fail("Refunds and credits can't exceed the Connects spent.");
  }
}

export function validateMoney(label: string, cents: number | undefined) {
  if (cents === undefined) return;
  if (!Number.isInteger(cents) || cents < 0) fail(`${label} must be a positive amount.`);
}

export function validateUrl(url: string | undefined, required = false) {
  const value = url?.trim();
  if (!value) {
    if (required) fail("Enter the Upwork job link.");
    return;
  }
  try {
    const u = new URL(value);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
  } catch {
    fail(`"${value}" isn't a valid link.`);
  }
}

// Opportunity math (SRS §4.5). Returns cents; horizon is undefined when unknown.
export function opportunityValue(o: {
  kind: "one_time" | "monthly" | "bulk";
  unitPriceCents?: number;
  quantityPerMonth?: number;
  months?: number;
  bulkQuantity?: number;
  oneTimeValueCents?: number;
}): { monthlyPotentialCents?: number; horizonPotentialCents?: number } {
  if (o.kind === "one_time") {
    return { horizonPotentialCents: o.oneTimeValueCents };
  }
  if (o.kind === "bulk") {
    if (o.unitPriceCents === undefined || o.bulkQuantity === undefined) return {};
    return { horizonPotentialCents: o.unitPriceCents * o.bulkQuantity };
  }
  if (o.unitPriceCents === undefined || o.quantityPerMonth === undefined) return {};
  const monthly = o.unitPriceCents * o.quantityPerMonth;
  return {
    monthlyPotentialCents: monthly,
    horizonPotentialCents: o.months ? monthly * o.months : undefined,
  };
}

// Roles that may correct a bid's original submission details (with audit).
export function canCorrectOriginals(viewer: Viewer) {
  return viewer.hasRole("owner") || viewer.hasRole("buh") || viewer.hasRole("admin");
}

export async function requireProfileAccess(
  ctx: QueryCtx,
  viewer: Viewer,
  profileId: Id<"upworkProfiles">,
) {
  const scope = await profileScope(ctx, viewer.user);
  if (scope !== "all" && !scope.has(profileId)) {
    fail("You don't have access to that Upwork profile.");
  }
}

export async function loadScoped<T extends "bids" | "leads">(
  ctx: QueryCtx,
  viewer: Viewer,
  table: T,
  id: Id<T>,
): Promise<Doc<T>> {
  const doc = (await ctx.db.get(id)) as Doc<T> | null;
  if (!doc) fail("Record not found.");
  await requireProfileAccess(ctx, viewer, (doc as unknown as { profileId: Id<"upworkProfiles"> }).profileId);
  return doc;
}

// Who may be credited as the seller on a new record: bidders only credit
// themselves; agency-wide roles may record on behalf of a bidder.
export async function resolveSeller(
  ctx: QueryCtx,
  viewer: Viewer,
  requested: Id<"users"> | undefined,
): Promise<Id<"users">> {
  const onBehalf = viewer.hasRole("owner") || viewer.hasRole("buh") || viewer.hasRole("admin");
  if (!requested || requested === viewer.user._id) return viewer.user._id;
  if (!onBehalf) fail("You can only record your own bids and leads.");
  const user = await ctx.db.get(requested);
  if (!user || user.status !== "active") fail("Choose an active seller.");
  return requested;
}

export async function snapshotOpportunity(
  ctx: MutationCtx,
  lead: Doc<"leads">,
  opportunity: NonNullable<Doc<"leads">["opportunity"]>,
  reason: "saved" | "at_conversion" | "lost" | "reopened",
  byId: Id<"users">,
) {
  const value = opportunityValue(opportunity);
  await ctx.db.insert("opportunityVersions", {
    leadId: lead._id,
    version: opportunity.version,
    reason,
    snapshot: opportunity,
    monthlyPotentialCents: value.monthlyPotentialCents,
    horizonPotentialCents: value.horizonPotentialCents,
    at: Date.now(),
    byId,
  });
}
