import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { audit, fail, nextCode } from "./core";
import { DAY_MS, DEFAULT_TIMING, type Timing } from "./timing";

// The verified journal (SRS §4.2–4.6, §7.2). Every event moves an amount from
// one money stage to another; "outside" (client, Upwork, vendors) is no stage.
// Balances are replayed from events — never stored — so period and as-of
// totals are reproducible, and corrections are reversing events.

export type Stage = "escrow" | "review" | "pending" | "available" | "bank";
export const STAGES: Stage[] = ["escrow", "review", "pending", "available", "bank"];
export type Kind = Doc<"financialEvents">["kind"];
export type Category = NonNullable<Doc<"financialEvents">["category"]>;
export type Pools = Record<Stage, number>;

export const emptyPools = (): Pools => ({ escrow: 0, review: 0, pending: 0, available: 0, bank: 0 });

/** Which stage an event leaves and enters. `chosen` is Finance's pick where the kind allows one. */
export function flowFor(kind: Kind, chosen?: Stage): { from?: Stage; to?: Stage } {
  switch (kind) {
    case "funded":
      return { to: "escrow" };
    case "submitted":
      return { from: "escrow", to: "review" };
    case "hourly_invoiced":
      return { to: "review" };
    case "released":
      if (chosen && chosen !== "escrow" && chosen !== "review") fail("A release comes from escrow, review, or directly.");
      return { from: chosen, to: "pending" };
    case "cleared":
      return { from: "pending", to: "available" };
    case "refund":
      if (!chosen || chosen === "bank") fail("Choose which stage the refund came out of.");
      return { from: chosen };
    case "withdrawal":
      return { from: "available", to: "bank" };
    case "expense":
      if (chosen && chosen !== "available" && chosen !== "pending") fail("Upwork charges come out of the pending or available balance, or are paid by card.");
      return { from: chosen };
    case "opening_balance":
      if (!chosen || chosen === "bank") fail("Choose the stage this opening balance is in.");
      return { to: chosen };
  }
}

export function applyTo(pools: Pools, e: Pick<Doc<"financialEvents">, "fromStage" | "toStage" | "amountCents">) {
  if (e.fromStage) pools[e.fromStage] -= e.amountCents;
  if (e.toStage) pools[e.toStage] += e.amountCents;
  return pools;
}

export function poolsOf(events: Doc<"financialEvents">[], asOf = Infinity) {
  const pools = emptyPools();
  for (const e of events) if (e.effectiveAt <= asOf) applyTo(pools, e);
  return pools;
}

/** +1 for an original event, −1 for its reversal (for kind-based totals). */
export const sign = (e: Doc<"financialEvents">) => (e.reversesId ? -1 : 1);
/** The stage a refund/expense was taken from, also for its reversal. */
export const sourceStage = (e: Doc<"financialEvents">) => (e.reversesId ? e.toStage : e.fromStage);

export type PeriodTotals = {
  releasedCents: number; // gross earnings released in the period
  refundedCents: number; // all confirmed refunds
  refundedAfterReleaseCents: number; // refunds of earned money (pending/available)
  fundedCents: number;
  newlyAvailableCents: number;
  withdrawnCents: number;
  expenses: Record<Category, number>;
  expenseTotalCents: number;
  connectsPurchased: number;
  netEarningsCents: number; // released − service fees − VAT − refunds of earned money
};

export function periodTotals(events: Doc<"financialEvents">[], from = -Infinity, to = Infinity): PeriodTotals {
  const t: PeriodTotals = {
    releasedCents: 0,
    refundedCents: 0,
    refundedAfterReleaseCents: 0,
    fundedCents: 0,
    newlyAvailableCents: 0,
    withdrawnCents: 0,
    expenses: { service_fee: 0, connects_purchase: 0, subscription: 0, vat: 0, withdrawal_fee: 0, other_upwork: 0 },
    expenseTotalCents: 0,
    connectsPurchased: 0,
    netEarningsCents: 0,
  };
  for (const e of events) {
    if (e.effectiveAt < from || e.effectiveAt > to) continue;
    const amt = sign(e) * e.amountCents;
    switch (e.kind) {
      case "released":
        t.releasedCents += amt;
        break;
      case "funded":
        t.fundedCents += amt;
        break;
      case "cleared":
        t.newlyAvailableCents += amt;
        break;
      case "withdrawal":
        t.withdrawnCents += amt;
        break;
      case "refund": {
        t.refundedCents += amt;
        const s = sourceStage(e);
        if (s === "pending" || s === "available") t.refundedAfterReleaseCents += amt;
        break;
      }
      case "expense":
        if (e.category) t.expenses[e.category] += amt;
        t.expenseTotalCents += amt;
        if (e.category === "connects_purchase") t.connectsPurchased += sign(e) * (e.connectsQty ?? 0);
        break;
    }
  }
  t.netEarningsCents = t.releasedCents - t.expenses.service_fee - t.expenses.vat - t.refundedAfterReleaseCents;
  return t;
}

/** Ledger facts for one milestone: what the platform has confirmed. */
export function milestoneMoney(events: Doc<"financialEvents">[]) {
  let funded = 0;
  let released = 0;
  let lastReleaseAt: number | undefined;
  for (const e of events) {
    if (e.kind === "funded") funded += sign(e) * e.amountCents;
    if (e.kind === "released") {
      released += sign(e) * e.amountCents;
      if (!e.reversesId) lastReleaseAt = Math.max(lastReleaseAt ?? 0, e.effectiveAt);
    }
  }
  const pools = poolsOf(events);
  return { fundedCents: funded, inEscrowCents: pools.escrow, inReviewCents: pools.review, releasedCents: released, lastReleaseAt };
}

export const projectedClearAt = (releaseAt: number, t: Timing = DEFAULT_TIMING) => releaseAt + t.holdDays * DAY_MS;

// ── Posting ─────────────────────────────────────────────────────────────────

export type PostInput = {
  kind: Kind;
  category?: Category;
  profileId: Id<"upworkProfiles">;
  clientId?: Id<"clients">;
  contractId?: Id<"contracts">;
  milestoneId?: Id<"milestones">;
  hourlyWeekId?: Id<"hourlyWeeks">;
  relatedEventId?: Id<"financialEvents">;
  refundCaseId?: Id<"refundCases">;
  stage?: Stage; // Finance's choice where the kind allows one
  amountCents: number;
  currency?: string;
  originalAmount?: number;
  fxRate?: number;
  connectsQty?: number;
  effectiveAt: number;
  sourceRef?: string;
  importBatchId?: Id<"importBatches">;
  evidence?: string;
  notes?: string;
};

async function eventsBy(ctx: QueryCtx, field: "milestoneId" | "contractId" | "profileId", id: string) {
  if (field === "milestoneId")
    return ctx.db.query("financialEvents").withIndex("by_milestone", (q) => q.eq("milestoneId", id as Id<"milestones">)).collect();
  if (field === "contractId")
    return ctx.db.query("financialEvents").withIndex("by_contract", (q) => q.eq("contractId", id as Id<"contracts">)).collect();
  return ctx.db.query("financialEvents").withIndex("by_profile", (q) => q.eq("profileId", id as Id<"upworkProfiles">)).collect();
}

const STAGE_LABEL: Record<Stage, string> = {
  escrow: "escrow",
  review: "in review",
  pending: "pending",
  available: "available",
  bank: "bank",
};

/** A guard that fails, or (for the Owner) records that it was overridden. */
export type Lock = (locked: boolean, message: string) => void;
const strict: Lock = (locked, message) => {
  if (locked) fail(message);
};

/** Owner-aware guard: the Owner passes every balance/state lock, and `overridden()` reports whether one was hit. */
export function ownerLock(isOwner: boolean) {
  let hit = false;
  const lock: Lock = (locked, message) => {
    if (!locked) return;
    if (!isOwner) fail(message);
    hit = true;
  };
  return { lock, overridden: () => hit };
}

// Money can't leave a stage it isn't in (SRS §7.1: no negative stage balances).
async function assertCanLeave(
  ctx: QueryCtx,
  e: { fromStage?: Stage; amountCents: number; effectiveAt: number; profileId: Id<"upworkProfiles">; milestoneId?: Id<"milestones">; contractId?: Id<"contracts"> },
  contract: Doc<"contracts"> | null,
  lock: Lock = strict,
) {
  const from = e.fromStage;
  if (!from) return;
  const money = (c: number) => `$${(c / 100).toFixed(2)}`;
  if ((from === "escrow" || from === "review") && e.milestoneId) {
    const pool = poolsOf(await eventsBy(ctx, "milestoneId", e.milestoneId))[from];
    lock(pool < e.amountCents, `Only ${money(pool)} of this milestone is ${STAGE_LABEL[from]}.`);
  } else if (from === "review" && contract?.billing === "hourly" && e.contractId) {
    const pool = poolsOf(await eventsBy(ctx, "contractId", e.contractId)).review;
    lock(pool < e.amountCents, `Only ${money(pool)} of this contract is in review.`);
  }
  const profileEvents = await eventsBy(ctx, "profileId", e.profileId);
  const atDate = poolsOf(profileEvents, e.effectiveAt)[from];
  const now = poolsOf(profileEvents)[from];
  const pool = Math.min(atDate, now);
  lock(
    pool < e.amountCents,
    `The profile's ${STAGE_LABEL[from]} balance is only ${money(pool)}${atDate < now ? " on that date" : ""}. Record the earlier movements first.`,
  );
}

export async function postEvent(ctx: MutationCtx, actor: Doc<"users">, input: PostInput) {
  // Balance and state guards hold for everyone but the Owner; an Owner posting
  // past one is flagged as an override in the audit trail.
  const { lock, overridden } = ownerLock(actor.roles.includes("owner"));
  const amount = input.amountCents;
  if (!Number.isInteger(amount) || amount <= 0) fail("Enter an amount above $0.");
  if (!Number.isFinite(input.effectiveAt)) fail("Enter the transaction date.");
  if (input.effectiveAt > Date.now() + DAY_MS) fail("The transaction date can't be in the future.");
  const sourceRef = input.sourceRef?.trim() || undefined;
  if (sourceRef) {
    const dup = (
      await ctx.db
        .query("financialEvents")
        .withIndex("by_source", (q) => q.eq("profileId", input.profileId).eq("sourceRef", sourceRef))
        .collect()
    ).find((e) => !e.reversesId);
    lock(Boolean(dup), `Upwork reference ${sourceRef} is already recorded as ${dup?.code}.`);
  }

  // Resolve and cross-check links: milestone → contract → client → profile.
  let { clientId, contractId } = input;
  const milestone = input.milestoneId ? await ctx.db.get(input.milestoneId) : null;
  if (input.milestoneId && !milestone) fail("Milestone not found.");
  if (milestone) {
    if (contractId && contractId !== milestone.contractId) fail("That milestone belongs to a different contract.");
    contractId = milestone.contractId;
  }
  const related = input.relatedEventId ? await ctx.db.get(input.relatedEventId) : null;
  if (input.relatedEventId && !related) fail("Linked event not found.");
  if (related) {
    if (related.kind !== "released" || related.reversesId) fail("Clearings and fees link to a release event.");
    contractId ??= related.contractId;
    clientId ??= related.clientId;
  }
  const contract = contractId ? await ctx.db.get(contractId) : null;
  if (contractId && !contract) fail("Contract not found.");
  if (contract) {
    if (clientId && clientId !== contract.clientId) fail("That contract belongs to a different client.");
    clientId = contract.clientId;
  }
  const client = clientId ? await ctx.db.get(clientId) : null;
  if (clientId && !client) fail("Client not found.");
  if (client && client.profileId !== input.profileId) fail("That client belongs to a different Upwork profile.");
  if (related && related.profileId !== input.profileId) fail("The linked release is on a different profile.");

  const { from, to } = flowFor(input.kind, input.stage);
  switch (input.kind) {
    case "funded":
    case "submitted":
      if (!milestone) fail("Link the milestone this money belongs to.");
      if (contract?.billing !== "fixed") fail("Escrow applies to fixed-price milestones only.");
      lock(Boolean(milestone.cancelledAt), "That milestone was cancelled.");
      break;
    case "hourly_invoiced":
      if (contract?.billing !== "hourly") fail("Link the hourly contract this invoice belongs to.");
      break;
    case "released":
      if (!contract) fail("Link the contract this release belongs to.");
      if (contract.billing === "fixed" && (from === "escrow" || from === "review") && !milestone) {
        fail("Releases from escrow or review need the milestone.");
      }
      break;
    case "refund":
      if (!client) fail("Link the client who was refunded.");
      break;
    case "expense":
      if (!input.category) fail("Choose the expense category.");
      if (input.connectsQty !== undefined && (!Number.isInteger(input.connectsQty) || input.connectsQty <= 0)) {
        fail("Connects quantity must be a whole number.");
      }
      break;
  }
  if (input.kind !== "expense" && input.category) fail("Only expenses have a category.");

  // Partial escrow: never more funded or released than the milestone is worth.
  if (milestone && (input.kind === "funded" || (input.kind === "released" && !from))) {
    const m = milestoneMoney(await eventsBy(ctx, "milestoneId", milestone._id));
    const already = input.kind === "funded" ? m.fundedCents : m.releasedCents;
    lock(already + amount > milestone.amountCents, `That would take this milestone above its ${`$${(milestone.amountCents / 100).toFixed(2)}`} value.`);
  }
  // A clearing or fee can't exceed what's left pending on its release.
  if (related && from === "pending") {
    const linked = await ctx.db.query("financialEvents").withIndex("by_related", (q) => q.eq("relatedEventId", related._id)).collect();
    const used = linked.filter((e) => e.fromStage === "pending" || e.toStage === "pending").reduce((s, e) => s + (e.fromStage === "pending" ? e.amountCents : -e.amountCents), 0);
    const left = related.amountCents - used;
    lock(amount > left, `Only $${(left / 100).toFixed(2)} of ${related.code} is still pending.`);
  }
  await assertCanLeave(ctx, { fromStage: from, amountCents: amount, effectiveAt: input.effectiveAt, profileId: input.profileId, milestoneId: milestone?._id, contractId }, contract, lock);

  const code = await nextCode(ctx, "FIN", { yearly: true });
  const eventId = await ctx.db.insert("financialEvents", {
    code,
    kind: input.kind,
    category: input.category,
    profileId: input.profileId,
    clientId,
    contractId,
    milestoneId: milestone?._id,
    hourlyWeekId: input.hourlyWeekId,
    relatedEventId: related?._id,
    refundCaseId: input.refundCaseId,
    fromStage: from,
    toStage: to,
    amountCents: amount,
    currency: (input.currency?.trim() || "USD").toUpperCase(),
    originalAmount: input.originalAmount,
    fxRate: input.fxRate,
    connectsQty: input.connectsQty,
    effectiveAt: input.effectiveAt,
    postedAt: Date.now(),
    sourceRef,
    importBatchId: input.importBatchId,
    evidence: input.evidence?.trim() || undefined,
    notes: input.notes?.trim() || undefined,
    createdBy: actor._id,
  });
  await audit(ctx, actor, {
    action: `finance.${input.kind}`,
    entityType: "financialEvent",
    entityId: eventId,
    entityCode: code,
    clientId,
    summary: `${code}: ${input.kind.replace("_", " ")}${input.category ? ` (${input.category.replace("_", " ")})` : ""} $${(amount / 100).toFixed(2)}${sourceRef ? ` · ref ${sourceRef}` : ""}`,
    after: { kind: input.kind, from, to, amountCents: amount, sourceRef, importBatchId: input.importBatchId },
    override: overridden(),
  });
  return { eventId, code };
}

/** Corrections are compensating events: the same amount flowing back. */
export async function reverseEvent(ctx: MutationCtx, actor: Doc<"users">, eventId: Id<"financialEvents">, reason: string) {
  const e = await ctx.db.get(eventId);
  if (!e) fail("Event not found.");
  if (e.reversesId) fail("A reversal can't be reversed. Record a new event instead.");
  if (!reason.trim()) fail("Give a reason for the reversal.");
  const existing = await ctx.db.query("financialEvents").withIndex("by_reverses", (q) => q.eq("reversesId", eventId)).first();
  if (existing) fail(`${e.code} was already reversed by ${existing.code}.`);
  const dependants = (await ctx.db.query("financialEvents").withIndex("by_related", (q) => q.eq("relatedEventId", eventId)).collect()).filter((d) => !d.reversesId);
  for (const d of dependants) {
    const undone = await ctx.db.query("financialEvents").withIndex("by_reverses", (q) => q.eq("reversesId", d._id)).first();
    if (!undone) fail(`Reverse ${d.code} first — it's linked to this event.`);
  }
  const contract = e.contractId ? await ctx.db.get(e.contractId) : null;
  const now = Date.now();
  await assertCanLeave(ctx, { fromStage: e.toStage, amountCents: e.amountCents, effectiveAt: now, profileId: e.profileId, milestoneId: e.milestoneId, contractId: e.contractId }, contract);
  const code = await nextCode(ctx, "FIN", { yearly: true });
  const { _id, _creationTime, code: _c, ...rest } = e;
  const reversalId = await ctx.db.insert("financialEvents", {
    ...rest,
    code,
    fromStage: e.toStage,
    toStage: e.fromStage,
    sourceRef: undefined,
    importBatchId: undefined,
    effectiveAt: now,
    postedAt: now,
    reversesId: e._id,
    reason: reason.trim(),
    createdBy: actor._id,
  });
  if (e.refundCaseId) {
    const rc = await ctx.db.get(e.refundCaseId);
    if (rc?.status === "settled") await ctx.db.patch(rc._id, { status: "requested", settledEventId: undefined, resolvedAt: undefined, resolvedBy: undefined });
  }
  await audit(ctx, actor, {
    action: "finance.reversed",
    entityType: "financialEvent",
    entityId: reversalId,
    entityCode: code,
    clientId: e.clientId,
    summary: `${code} reverses ${e.code} ($${(e.amountCents / 100).toFixed(2)})`,
    reason: reason.trim(),
  });
  return { eventId: reversalId, code };
}
