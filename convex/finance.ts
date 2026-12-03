import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { audit, fail, nextCode, profileScope, type Viewer } from "./lib/core";
import {
  contractPlan,
  DAY_MS,
  hourlyAvailableAt,
  loadClient,
  loadTiming,
  milestoneForecast,
  utcDay,
} from "./lib/delivery";
import { authedMutation, authedQuery } from "./lib/functions";
import {
  milestoneMoney,
  periodTotals,
  poolsOf,
  postEvent,
  projectedClearAt,
  reverseEvent,

  type Pools,
} from "./lib/ledger";
import { netConnects, opportunityValue } from "./lib/sales";
import { contractBillingValidator, expenseCategoryValidator, financeKindValidator, moneyStageValidator } from "./schema";

// Finance alone confirms money (SRS §3). Everything here reads or writes the
// verified journal; PM forecasts never post to it.

async function scopedProfiles(ctx: QueryCtx, viewer: Viewer, profileId?: Id<"upworkProfiles">) {
  const scope = await profileScope(ctx, viewer.user);
  const profiles = (await ctx.db.query("upworkProfiles").collect()).filter((p) => scope === "all" || scope.has(p._id));
  if (profileId && !profiles.some((p) => p._id === profileId)) fail("You don't have access to that Upwork profile.");
  return profileId ? profiles.filter((p) => p._id === profileId) : profiles;
}

async function eventsFor(ctx: QueryCtx, profiles: Doc<"upworkProfiles">[]) {
  const lists = await Promise.all(
    profiles.map((p) => ctx.db.query("financialEvents").withIndex("by_profile", (q) => q.eq("profileId", p._id)).collect()),
  );
  return lists.flat().sort((a, b) => b.effectiveAt - a.effectiveAt || b.postedAt - a.postedAt);
}

async function describe(ctx: QueryCtx, events: Doc<"financialEvents">[]) {
  const cache = new Map<string, Doc<"clients"> | Doc<"contracts"> | Doc<"milestones"> | Doc<"upworkProfiles"> | Doc<"users"> | Doc<"importBatches"> | null>();
  const get = async <T extends "clients" | "contracts" | "milestones" | "upworkProfiles" | "users" | "importBatches">(id: Id<T> | undefined) => {
    if (!id) return null;
    if (!cache.has(id)) cache.set(id, (await ctx.db.get(id)) as never);
    return cache.get(id) as Doc<T> | null;
  };
  const reversedBy = new Map<Id<"financialEvents">, string>();
  for (const e of events) if (e.reversesId) reversedBy.set(e.reversesId, e.code);
  const byId = new Map(events.map((e) => [e._id, e.code]));
  return Promise.all(
    events.map(async (e) => ({
      ...e,
      profileName: (await get(e.profileId))?.name ?? "—",
      clientName: (await get(e.clientId))?.name,
      contractCode: (await get(e.contractId))?.code,
      milestoneCode: (await get(e.milestoneId))?.code,
      createdByName: (await get(e.createdBy))?.name ?? "—",
      importCode: (await get(e.importBatchId))?.code,
      reversedByCode: reversedBy.get(e._id),
      reversesCode: e.reversesId ? byId.get(e.reversesId) : undefined,
    })),
  );
}

// ── Transactions & expenses (PAGE-FINANCE-TRANSACTIONS-01) ─────────────────

export const transactions = authedQuery({
  args: {
    from: v.optional(v.number()),
    to: v.optional(v.number()),
    profileId: v.optional(v.id("upworkProfiles")),
    tab: v.union(v.literal("transactions"), v.literal("expenses")),
    category: v.optional(expenseCategoryValidator),
    kind: v.optional(financeKindValidator),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("finance.read");
    const profiles = await scopedProfiles(ctx, ctx.viewer, args.profileId);
    const all = await eventsFor(ctx, profiles);
    const from = args.from ?? -Infinity;
    const to = args.to !== undefined ? args.to + DAY_MS - 1 : Infinity; // inclusive day
    const inPeriod = all.filter((e) => e.effectiveAt >= from && e.effectiveAt <= to);
    const rows = inPeriod.filter((e) =>
      args.tab === "expenses"
        ? e.kind === "expense" && (!args.category || e.category === args.category)
        : e.kind !== "expense" && (!args.kind || e.kind === args.kind),
    );
    const described = await describe(ctx, rows);
    const q = args.search?.trim().toLowerCase();
    const filtered = q
      ? described.filter((r) =>
          [r.code, r.sourceRef ?? "", r.clientName ?? "", r.contractCode ?? "", r.notes ?? "", r.evidence ?? ""].some((x) =>
            x.toLowerCase().includes(q),
          ),
        )
      : described;

    const asOf = Math.min(to, Date.now());
    const pools = poolsOf(all, asOf);
    const totals = periodTotals(all, from, to);
    const lifetime = periodTotals(all);
    const unreconciled = (
      await Promise.all(
        (["matched", "unmatched"] as const).map((status) =>
          ctx.db.query("importRows").withIndex("by_status", (q2) => q2.eq("status", status)).collect(),
        ),
      )
    )
      .flat()
      .filter((r) => profiles.some((p) => p._id === r.profileId));
    const lastImport = (
      await Promise.all(
        profiles.map((p) => ctx.db.query("importBatches").withIndex("by_profile", (q2) => q2.eq("profileId", p._id)).order("desc").first()),
      )
    )
      .filter((b): b is Doc<"importBatches"> => Boolean(b))
      .sort((a, b) => b.importedAt - a.importedAt)[0];

    return {
      rows: filtered,
      position: {
        asOf,
        pools,
        releasedLifetimeCents: lifetime.releasedCents - lifetime.refundedAfterReleaseCents,
        withdrawnLifetimeCents: lifetime.withdrawnCents,
      },
      period: totals,
      reconciliation: {
        unreconciledRows: unreconciled.length,
        unreconciledCents: unreconciled.reduce((s, r) => s + Math.abs(r.amountCents ?? 0), 0),
        lastImportAt: lastImport?.importedAt,
        lastImportCode: lastImport?.code,
      },
      canWrite: ctx.viewer.can("finance.write"),
    };
  },
});

// Picker data for the Record event form.
export const formOptions = authedQuery({
  args: { profileId: v.optional(v.id("upworkProfiles")) },
  handler: async (ctx, { profileId }) => {
    ctx.viewer.require("finance.read");
    const profiles = await scopedProfiles(ctx, ctx.viewer);
    if (!profileId) return { profiles: profiles.map((p) => ({ _id: p._id, name: p.name })), clients: [], releases: [] };
    await scopedProfiles(ctx, ctx.viewer, profileId);
    const clients = await ctx.db.query("clients").withIndex("by_profile", (q) => q.eq("profileId", profileId)).collect();
    const out = [];
    for (const c of clients) {
      const contracts = await ctx.db.query("contracts").withIndex("by_client", (q) => q.eq("clientId", c._id)).collect();
      const cs = [];
      for (const k of contracts) {
        const plan = await contractPlan(ctx, k);
        cs.push({
          _id: k._id,
          code: k.code,
          title: k.title,
          billing: k.billing,
          status: k.status,
          milestones: plan.milestones
            .filter((m) => !m.cancelledAt || plan.ledger.some((e) => e.milestoneId === m._id))
            .map((m) => ({ _id: m._id, code: m.code, title: m.title, amountCents: m.amountCents, ...milestoneMoney(plan.ledger.filter((e) => e.milestoneId === m._id)) })),
          weeks: plan.weeks.map((w) => ({ _id: w._id, weekStart: w.weekStart, amountCents: w.amountCents })),
        });
      }
      out.push({ _id: c._id, code: c.code, name: c.name, contracts: cs });
    }
    // Releases with money still pending, for linking a clearing or fee.
    const events = await ctx.db.query("financialEvents").withIndex("by_profile", (q) => q.eq("profileId", profileId)).collect();
    const releases = events
      .filter((e) => e.kind === "released" && !e.reversesId && !events.some((r) => r.reversesId === e._id))
      .map((e) => {
        const linked = events.filter((x) => x.relatedEventId === e._id);
        const used = linked.reduce((s, x) => s + (x.fromStage === "pending" ? x.amountCents : x.toStage === "pending" ? -x.amountCents : 0), 0);
        return { _id: e._id, code: e.code, effectiveAt: e.effectiveAt, pendingCents: e.amountCents - used, clientId: e.clientId };
      })
      .filter((r) => r.pendingCents > 0);
    return { profiles: profiles.map((p) => ({ _id: p._id, name: p.name })), clients: out, releases };
  },
});

export const record = authedMutation({
  args: {
    kind: financeKindValidator,
    category: v.optional(expenseCategoryValidator),
    profileId: v.id("upworkProfiles"),
    clientId: v.optional(v.id("clients")),
    contractId: v.optional(v.id("contracts")),
    milestoneId: v.optional(v.id("milestones")),
    hourlyWeekId: v.optional(v.id("hourlyWeeks")),
    relatedEventId: v.optional(v.id("financialEvents")),
    stage: v.optional(moneyStageValidator),
    amountCents: v.number(),
    feeCents: v.optional(v.number()), // releases: Upwork service fee taken from the release
    currency: v.optional(v.string()),
    originalAmount: v.optional(v.number()),
    fxRate: v.optional(v.number()),
    connectsQty: v.optional(v.number()),
    effectiveAt: v.number(),
    sourceRef: v.optional(v.string()),
    evidence: v.optional(v.string()),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, { feeCents, ...input }) => {
    ctx.viewer.require("finance.write");
    await scopedProfiles(ctx, ctx.viewer, input.profileId);
    if (feeCents !== undefined && input.kind !== "released") fail("Only releases carry a service fee.");
    if (feeCents !== undefined && (!Number.isInteger(feeCents) || feeCents < 0 || feeCents > input.amountCents)) {
      fail("The service fee must be between $0 and the released amount.");
    }
    const posted = await postEvent(ctx, ctx.viewer.user, input);
    if (feeCents) {
      await postEvent(ctx, ctx.viewer.user, {
        kind: "expense",
        category: "service_fee",
        profileId: input.profileId,
        relatedEventId: posted.eventId,
        stage: "pending",
        amountCents: feeCents,
        effectiveAt: input.effectiveAt,
        evidence: input.evidence,
        notes: `Service fee on ${posted.code}`,
      });
    }
    return posted;
  },
});

export const reverse = authedMutation({
  args: { eventId: v.id("financialEvents"), reason: v.string() },
  handler: async (ctx, { eventId, reason }) => {
    ctx.viewer.require("finance.write");
    const e = await ctx.db.get(eventId);
    if (!e) fail("Event not found.");
    await scopedProfiles(ctx, ctx.viewer, e.profileId);
    return reverseEvent(ctx, ctx.viewer.user, eventId, reason);
  },
});

// ── Refund cases (SRS §4.6) ────────────────────────────────────────────────

export const requestRefund = authedMutation({
  args: { clientId: v.id("clients"), contractId: v.optional(v.id("contracts")), requestedCents: v.number(), reason: v.string() },
  handler: async (ctx, args) => {
    if (!ctx.viewer.can("finance.write") && !ctx.viewer.can("clients.write")) fail("You don't have permission to do that.");
    const client = await loadClient(ctx, ctx.viewer, args.clientId);
    if (!Number.isInteger(args.requestedCents) || args.requestedCents <= 0) fail("Enter the amount the client asked for.");
    if (!args.reason.trim()) fail("Give the reason for the refund request.");
    if (args.contractId) {
      const k = await ctx.db.get(args.contractId);
      if (!k || k.clientId !== client._id) fail("That contract belongs to a different client.");
    }
    const code = await nextCode(ctx, "RFD", { yearly: true });
    const id = await ctx.db.insert("refundCases", {
      code,
      clientId: client._id,
      contractId: args.contractId,
      profileId: client.profileId,
      requestedCents: args.requestedCents,
      reason: args.reason.trim(),
      status: "requested",
      requestedAt: Date.now(),
      requestedBy: ctx.viewer.user._id,
    });
    await audit(ctx, ctx.viewer.user, {
      action: "refund.requested",
      entityType: "refundCase",
      entityId: id,
      entityCode: code,
      clientId: client._id,
      summary: `${code}: client requested $${(args.requestedCents / 100).toFixed(2)} — a risk, not a cash change`,
      reason: args.reason.trim(),
    });
    return { refundCaseId: id, code };
  },
});

export const resolveRefund = authedMutation({
  args: {
    refundCaseId: v.id("refundCases"),
    outcome: v.union(v.literal("declined"), v.literal("settled")),
    note: v.optional(v.string()),
    // Settled: the confirmed refund as Upwork recorded it.
    amountCents: v.optional(v.number()),
    stage: v.optional(moneyStageValidator),
    effectiveAt: v.optional(v.number()),
    sourceRef: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("finance.write");
    const rc = await ctx.db.get(args.refundCaseId);
    if (!rc) fail("Refund case not found.");
    await scopedProfiles(ctx, ctx.viewer, rc.profileId);
    if (rc.status !== "requested") fail(`This refund case is already ${rc.status}.`);
    let settledEventId: Id<"financialEvents"> | undefined;
    if (args.outcome === "settled") {
      if (!args.amountCents || !args.stage || !args.effectiveAt) fail("Enter the confirmed refund amount, date and the stage it came from.");
      const posted = await postEvent(ctx, ctx.viewer.user, {
        kind: "refund",
        profileId: rc.profileId,
        clientId: rc.clientId,
        contractId: rc.contractId,
        refundCaseId: rc._id,
        stage: args.stage,
        amountCents: args.amountCents,
        effectiveAt: args.effectiveAt,
        sourceRef: args.sourceRef,
        notes: `Settles ${rc.code}`,
      });
      settledEventId = posted.eventId;
    }
    await ctx.db.patch(rc._id, {
      status: args.outcome,
      resolvedAt: Date.now(),
      resolvedBy: ctx.viewer.user._id,
      resolution: args.note?.trim() || undefined,
      settledEventId,
    });
    await audit(ctx, ctx.viewer.user, {
      action: `refund.${args.outcome}`,
      entityType: "refundCase",
      entityId: rc._id,
      entityCode: rc.code,
      clientId: rc.clientId,
      summary: `${rc.code} ${args.outcome}`,
      reason: args.note?.trim() || undefined,
    });
    return null;
  },
});

export const refundCases = authedQuery({
  args: { status: v.optional(v.union(v.literal("requested"), v.literal("declined"), v.literal("settled"))) },
  handler: async (ctx, { status }) => {
    ctx.viewer.require("finance.read");
    const profiles = await scopedProfiles(ctx, ctx.viewer);
    const cases = (await ctx.db.query("refundCases").order("desc").collect()).filter(
      (r) => profiles.some((p) => p._id === r.profileId) && (!status || r.status === status),
    );
    return Promise.all(
      cases.map(async (r) => ({ ...r, clientName: (await ctx.db.get(r.clientId))?.name ?? "—", clientCode: (await ctx.db.get(r.clientId))?.code })),
    );
  },
});

// ── Client finance (Client Details → Finance & activity) ───────────────────

export const clientFinance = authedQuery({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => {
    const client = await loadClient(ctx, ctx.viewer, clientId);
    const events = await ctx.db.query("financialEvents").withIndex("by_client", (q) => q.eq("clientId", clientId)).collect();
    const pools = poolsOf(events);
    const totals = periodTotals(events);
    const cases = await ctx.db.query("refundCases").withIndex("by_client", (q) => q.eq("clientId", clientId)).collect();
    const seesLedger = ctx.viewer.can("finance.read");
    return {
      // Client-level stages. Available/withdrawn are pooled per profile on
      // Upwork, so "available" here is this client's money that has cleared.
      summary: {
        escrowCents: pools.escrow,
        inReviewCents: pools.review,
        pendingCents: pools.pending,
        clearedCents: totals.newlyAvailableCents,
        releasedCents: totals.releasedCents - totals.refundedAfterReleaseCents,
        refundedCents: totals.refundedCents,
        lastEventAt: events.reduce<number | undefined>((m, e) => Math.max(m ?? 0, e.postedAt), undefined),
      },
      events: seesLedger ? (await describe(ctx, events.sort((a, b) => b.effectiveAt - a.effectiveAt))) : [],
      refundCases: cases.sort((a, b) => b.requestedAt - a.requestedAt),
      openRefundCents: cases.filter((r) => r.status === "requested").reduce((s, r) => s + r.requestedCents, 0),
      firstContractAt: client.firstEngagementAt,
      seesLedger,
      canRequestRefund: ctx.viewer.can("finance.write") || ctx.viewer.can("clients.write"),
      canResolveRefund: ctx.viewer.can("finance.write"),
    };
  },
});

// ── Owner Financial Dashboard (PAGE-FINANCE-DASHBOARD-01) ──────────────────

type Bucket = { thisWeek: number; nextWeek: number; thisMonth: number; nextMonth: number };

function bucketsFor(now: number) {
  const today = utcDay(now);
  const dow = (new Date(today).getUTCDay() + 6) % 7;
  const weekStart = today - dow * DAY_MS;
  const d = new Date(today);
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const nextMonthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  const monthAfter = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 1);
  return (at: number, b: Bucket, amount: number) => {
    if (at < today) at = today; // overdue expectations land today
    if (at < weekStart + 7 * DAY_MS) b.thisWeek += amount;
    else if (at < weekStart + 14 * DAY_MS) b.nextWeek += amount;
    if (at >= monthStart && at < nextMonthStart) b.thisMonth += amount;
    else if (at >= nextMonthStart && at < monthAfter) b.nextMonth += amount;
  };
}

export const dashboard = authedQuery({
  args: {
    from: v.number(),
    to: v.number(),
    profileId: v.optional(v.id("upworkProfiles")),
    // Contract filters (contract management upgrade). When any is set, figures
    // cover only money linked to matching contracts.
    clientId: v.optional(v.id("clients")),
    billing: v.optional(contractBillingValidator),
    contractStatus: v.optional(v.union(v.literal("initial_planning"), v.literal("active"), v.literal("paused"), v.literal("ended"))),
    pmId: v.optional(v.id("users")),
    sellerId: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("finance.read");
    const now = Date.now();
    const timing = await loadTiming(ctx);
    const profiles = await scopedProfiles(ctx, ctx.viewer, args.profileId);
    const filtered = Boolean(args.clientId || args.billing || args.contractStatus || args.pmId || args.sellerId);
    const clientOk = (c: Doc<"clients">) =>
      (!args.clientId || c._id === args.clientId) && (!args.pmId || c.pmId === args.pmId) && (!args.sellerId || c.sellerId === args.sellerId);
    const contractOk = (k: Doc<"contracts">) => (!args.billing || k.billing === args.billing) && (!args.contractStatus || k.status === args.contractStatus);
    const matching = new Set<Id<"contracts">>();
    if (filtered) {
      for (const p of profiles) {
        for (const c of await ctx.db.query("clients").withIndex("by_profile", (q) => q.eq("profileId", p._id)).collect()) {
          if (!clientOk(c)) continue;
          for (const k of await ctx.db.query("contracts").withIndex("by_client", (q) => q.eq("clientId", c._id)).collect()) if (contractOk(k)) matching.add(k._id);
        }
      }
    }
    const allEvents = await eventsFor(ctx, profiles);
    const events = filtered ? allEvents.filter((e) => e.contractId && matching.has(e.contractId)) : allEvents;
    args = { ...args, to: args.to + DAY_MS - 1 }; // inclusive day
    const asOf = Math.min(args.to, now);
    const pools: Pools = poolsOf(events, asOf);
    const period = periodTotals(events, args.from, args.to);
    const span = args.to - args.from;
    const previous = periodTotals(events, args.from - span - 1, args.from - 1);

    // Trend: last 6 calendar months of earned vs expenses.
    const d = new Date(asOf);
    const trend = [];
    for (let i = 5; i >= 0; i--) {
      const s = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1);
      const e = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i + 1, 1) - 1;
      const t = periodTotals(events, s, e);
      trend.push({
        month: new Date(s).toLocaleString("en-US", { month: "short", timeZone: "UTC" }),
        earnedCents: t.releasedCents - t.refundedAfterReleaseCents,
        expensesCents: t.expenseTotalCents,
        netCents: t.netEarningsCents,
      });
    }

    // Cash forecast: confirmed pending money, then PM plans (at-risk kept apart).
    const place = bucketsFor(now);
    const confirmed: Bucket = { thisWeek: 0, nextWeek: 0, thisMonth: 0, nextMonth: 0 };
    const planned: Bucket = { thisWeek: 0, nextWeek: 0, thisMonth: 0, nextMonth: 0 };
    let atRiskCents = 0;
    let expected30 = 0;
    const in30 = (at: number) => at <= now + 30 * DAY_MS;
    for (const e of events) {
      if (e.kind !== "released" || e.reversesId) continue;
      const linked = events.filter((x) => x.relatedEventId === e._id);
      const used = linked.reduce((s, x) => s + (x.fromStage === "pending" ? x.amountCents : x.toStage === "pending" ? -x.amountCents : 0), 0);
      const left = e.amountCents - used;
      if (left <= 0 || events.some((r) => r.reversesId === e._id)) continue;
      const at = projectedClearAt(e.effectiveAt, timing);
      place(at, confirmed, left);
      if (in30(at)) expected30 += left;
    }
    const perProfile = new Map<Id<"upworkProfiles">, { expected30: number; clients: number; opportunity: number }>();
    for (const p of profiles) perProfile.set(p._id, { expected30: 0, clients: 0, opportunity: 0 });
    let clientsAtRisk = 0;
    for (const p of profiles) {
      const clients = await ctx.db.query("clients").withIndex("by_profile", (q) => q.eq("profileId", p._id)).collect();
      perProfile.get(p._id)!.clients = clients.filter((c) => (c.status === "active" || c.status === "trial") && (!filtered || clientOk(c))).length;
      for (const c of clients) {
        if (filtered && !clientOk(c)) continue;
        let clientRisk = 0;
        const contracts = await ctx.db.query("contracts").withIndex("by_client", (q) => q.eq("clientId", c._id)).collect();
        for (const k of contracts) {
          if (filtered && !matching.has(k._id)) continue;
          // Ended contracts still carry receivables: delivered milestones and logged weeks.
          const plan = await contractPlan(ctx, k);
          if (k.billing === "fixed") {
            for (const m of plan.milestones) {
              if (m.cancelledAt) continue;
              const money = milestoneMoney(plan.ledger.filter((e) => e.milestoneId === m._id));
              const remaining = m.amountCents - money.releasedCents;
              if (remaining <= 0) continue;
              const f = milestoneForecast(m, now, plan.timing);
              if (f.reliability === "at_risk" || !f.expectedAvailableAt || (k.status === "paused" && !m.submittedAt && !m.approvedAt)) {
                atRiskCents += remaining;
                clientRisk += remaining;
                continue;
              }
              place(f.expectedAvailableAt, planned, remaining);
              if (in30(f.expectedAvailableAt)) {
                expected30 += remaining;
                perProfile.get(p._id)!.expected30 += remaining;
              }
            }
          } else {
            const billed = new Set(plan.ledger.map((e) => e.hourlyWeekId).filter(Boolean));
            for (const w of plan.weeks) {
              if (billed.has(w._id)) continue;
              const at = hourlyAvailableAt(w.weekStart, timing);
              if (at < utcDay(now) - 30 * DAY_MS) continue; // long past: should be in the ledger by now
              place(at, planned, w.amountCents);
              if (in30(at)) {
                expected30 += w.amountCents;
                perProfile.get(p._id)!.expected30 += w.amountCents;
              }
            }
          }
        }
        if (clientRisk > 0) clientsAtRisk++;
      }
    }

    // Client potential from open lead opportunities (never earnings).
    let opportunityCents = 0;
    let recurringMonthlyCents = 0;
    for (const p of profiles) {
      const leads = await ctx.db.query("leads").withIndex("by_profile", (q) => q.eq("profileId", p._id)).collect();
      for (const l of leads) {
        if (!l.opportunity || l.opportunity.status !== "open") continue;
        if (args.sellerId && l.ownerId !== args.sellerId) continue;
        if (filtered && !args.sellerId) continue; // opportunity isn't contract money
        const val = opportunityValue(l.opportunity);
        const horizon = val.horizonPotentialCents ?? val.monthlyPotentialCents ?? 0;
        opportunityCents += horizon;
        recurringMonthlyCents += val.monthlyPotentialCents ?? 0;
        perProfile.get(p._id)!.opportunity += horizon;
      }
    }

    // Connects: purchases are the expense; bid usage is allocation only.
    const lifetime = periodTotals(events);
    const costPerConnect = lifetime.connectsPurchased > 0 ? lifetime.expenses.connects_purchase / lifetime.connectsPurchased : undefined;
    let connectsUsed = 0;
    for (const p of profiles) {
      const bids = await ctx.db
        .query("bids")
        .withIndex("by_profile", (q) => q.eq("profileId", p._id).gte("submittedAt", args.from).lte("submittedAt", args.to))
        .collect();
      connectsUsed += bids.reduce((s, b) => s + netConnects(b), 0);
    }

    const byProfile = profiles.map((p) => {
      const t = periodTotals(events.filter((e) => e.profileId === p._id), args.from, args.to);
      const extra = perProfile.get(p._id)!;
      const earned = t.releasedCents - t.refundedAfterReleaseCents;
      return {
        _id: p._id,
        name: p.name,
        earnedCents: earned,
        expected30Cents: extra.expected30,
        opportunityCents: extra.opportunity,
        expensesCents: t.expenseTotalCents,
        netCents: earned - t.expenseTotalCents,
        clients: extra.clients,
      };
    });

    const unreconciled = (
      await Promise.all(
        (["matched", "unmatched"] as const).map((status) => ctx.db.query("importRows").withIndex("by_status", (q) => q.eq("status", status)).collect()),
      )
    )
      .flat()
      .filter((r) => profiles.some((p) => p._id === r.profileId)).length;
    const openRefunds = (await ctx.db.query("refundCases").withIndex("by_status", (q) => q.eq("status", "requested")).collect()).filter((r) =>
      profiles.some((p) => p._id === r.profileId),
    );

    const earned = period.releasedCents - period.refundedAfterReleaseCents;
    const prevEarned = previous.releasedCents - previous.refundedAfterReleaseCents;
    return {
      asOf,
      contractFiltered: filtered,
      kpis: {
        earnedCents: earned,
        earnedChange: prevEarned > 0 ? (earned - prevEarned) / prevEarned : undefined,
        availableCents: pools.available,
        expected30Cents: expected30,
        opportunityCents,
        expensesCents: period.expenseTotalCents,
        // Bank cash flow: money received from withdrawals − Upwork charges in the period.
        netCashFlowCents: period.withdrawnCents - period.expenseTotalCents,
        netEarningsCents: period.netEarningsCents,
      },
      pools,
      period,
      trend,
      forecast: { confirmed, planned, atRiskCents },
      opportunities: { totalCents: opportunityCents, recurringMonthlyCents, atRiskCents },
      connects: { purchased: period.connectsPurchased, purchasedCostCents: period.expenses.connects_purchase, used: connectsUsed, costPerConnect, allocatedCostCents: costPerConnect !== undefined ? Math.round(connectsUsed * costPerConnect) : undefined },
      byProfile,
      insights: {
        clientsAtRisk,
        unreconciledRows: unreconciled,
        openRefundCount: openRefunds.length,
        openRefundCents: openRefunds.reduce((s, r) => s + r.requestedCents, 0),
      },
      hasData: events.length > 0,
    };
  },
});
