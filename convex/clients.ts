import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { audit, fail, nextCode, profileScope } from "./lib/core";
import {
  canPlanBilling,
  contractPlan,
  loadClient,
  loadContract,
  milestoneForecast,
  mondayOf,
  userNames,
  type ContractForecast,
} from "./lib/delivery";
import { contractMoney, milestoneState, profilePaidOut, ratesOf, termsAt, weekState } from "./lib/contracts";
import { authedMutation, authedQuery } from "./lib/functions";
import { periodTotals, poolsOf } from "./lib/ledger";
import { loadScoped, snapshotOpportunity, validateMoney, validateUrl } from "./lib/sales";
import {
  clientStatusValidator,
  contractBillingValidator,
  engagementValidator,
  relationshipValidator,
} from "./schema";

// Lead → Client (MOD-CLIENT-03). Requires a confirmed hire (outcome Won).
// Creates one client and its first contract in a single transaction, so a
// lead can never produce two clients.
export const convertLead = authedMutation({
  args: {
    leadId: v.id("leads"),
    name: v.string(),
    company: v.optional(v.string()),
    title: v.string(),
    engagement: engagementValidator,
    billing: contractBillingValidator,
    relationship: relationshipValidator,
    agreedValueCents: v.optional(v.number()),
    hourlyRateCents: v.optional(v.number()),
    expectedThisMonthCents: v.optional(v.number()),
    startAt: v.number(),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("clients.write");
    const lead = await loadScoped(ctx, ctx.viewer, "leads", args.leadId);
    if (lead.clientId || lead.outcome === "converted") {
      fail("This lead has already been converted to a client.");
    }
    const existing = await ctx.db
      .query("clients")
      .withIndex("by_lead", (q) => q.eq("leadId", lead._id))
      .first();
    if (existing) fail(`This lead already has client ${existing.code}.`);
    const notWon = lead.outcome !== "won";
    if (notWon && !ctx.viewer.isOwner) {
      fail("Set the lead outcome to Won once the client has hired you, then convert.");
    }
    const name = args.name.trim();
    if (!name) fail("Enter the client name.");
    if (!args.title.trim()) fail("Enter the project / job title.");
    validateMoney("Agreed value", args.agreedValueCents);
    validateMoney("Hourly rate", args.hourlyRateCents);
    validateMoney("Expected this month", args.expectedThisMonthCents);

    const free = args.engagement === "free_trial";
    if (!free && args.billing === "fixed" && !args.agreedValueCents) {
      fail("Fixed-price contracts need the agreed project value.");
    }
    if (!free && args.billing === "hourly" && !args.hourlyRateCents) {
      fail("Hourly contracts need the hourly rate.");
    }

    const now = Date.now();
    // The profile's current PM becomes the account PM.
    const pmAssignment = (
      await ctx.db
        .query("profileAssignments")
        .withIndex("by_profile", (q) => q.eq("profileId", lead.profileId))
        .collect()
    ).find((a) => a.kind === "pm" && a.startAt <= now && (!a.endAt || a.endAt > now));
    const clientCode = await nextCode(ctx, "CLIENT", { yearly: true });
    const clientId = await ctx.db.insert("clients", {
      code: clientCode,
      leadId: lead._id,
      bidId: lead.bidId,
      profileId: lead.profileId,
      sellerId: lead.ownerId, // original seller keeps the credit
      createdBy: ctx.viewer.user._id,
      name,
      company: args.company?.trim() || undefined,
      status: args.engagement === "actual_contract" ? "active" : "trial",
      firstEngagementAt: args.startAt,
      notes: args.notes?.trim() || undefined,
      pmId: pmAssignment?.userId,
    });
    const contractCode = await nextCode(ctx, "CTR", { yearly: true });
    await ctx.db.insert("contracts", {
      code: contractCode,
      ownerId: pmAssignment?.userId,
      clientId,
      title: args.title.trim(),
      engagement: args.engagement,
      billing: args.billing,
      relationship: args.relationship,
      // Only the field for the chosen billing type is kept; free trials are $0.
      agreedValueCents: args.billing === "fixed" ? (free ? 0 : args.agreedValueCents) : undefined,
      hourlyRateCents: args.billing === "hourly" ? (free ? 0 : args.hourlyRateCents) : undefined,
      expectedThisMonthCents: free ? 0 : args.expectedThisMonthCents,
      startAt: args.startAt,
      status: "initial_planning",
      createdBy: ctx.viewer.user._id,
      trialOutcome: args.engagement === "actual_contract" ? undefined : "pending",
    });

    await ctx.db.patch(lead._id, {
      clientId,
      outcome: "converted",
      jobStatus: "hired_us",
      stage: "closed",
    });
    // The opportunity stays potential: snapshot it at conversion, never book it.
    if (lead.opportunity) {
      await snapshotOpportunity(ctx, lead, lead.opportunity, "at_conversion", ctx.viewer.user._id);
    }
    await ctx.db.insert("leadActivities", {
      leadId: lead._id,
      at: now,
      byId: ctx.viewer.user._id,
      type: "system",
      stage: "closed",
      summary: `Converted to client ${clientCode} (${contractCode})`,
    });
    await audit(ctx, ctx.viewer.user, {
      action: "client.created_from_lead",
      entityType: "client",
      entityId: clientId,
      entityCode: clientCode,
      summary: `${lead.code} → ${clientCode} with contract ${contractCode}${notWon ? ` (lead was ${lead.outcome}, not Won)` : ""}`,
      clientId,
      override: notWon,
      after: {
        engagement: args.engagement,
        billing: args.billing,
        relationship: args.relationship,
        agreedValueCents: args.agreedValueCents,
        hourlyRateCents: args.hourlyRateCents,
      },
    });
    return { clientId, clientCode, contractCode };
  },
});

// ── Clients list (PAGE-CLIENT-LIST-01) ──────────────────────────────────────

export const list = authedQuery({
  args: {
    search: v.optional(v.string()),
    status: v.optional(clientStatusValidator),
    profileId: v.optional(v.id("upworkProfiles")),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("clients.read");
    const scope = await profileScope(ctx, ctx.viewer.user);
    const me = ctx.viewer.user._id;
    let clients = await ctx.db.query("clients").order("desc").collect();
    clients = clients.filter((c) => scope === "all" || scope.has(c.profileId) || c.pmId === me);

    const profiles = new Map((await ctx.db.query("upworkProfiles").collect()).map((p) => [p._id, p.name]));
    const name = await userNames(ctx, clients.flatMap((c) => [c.sellerId, c.pmId]));
    const rows = await Promise.all(
      clients.map(async (c) => {
        const contracts = await ctx.db
          .query("contracts")
          .withIndex("by_client", (q) => q.eq("clientId", c._id))
          .collect();
        const plans = await Promise.all(contracts.map((k) => contractPlan(ctx, k)));
        const open = contracts.filter((k) => k.status !== "ended");
        const sum = (f: (x: ContractForecast) => number) => plans.reduce((s, p) => s + f(p.forecast), 0);
        const latest = [...contracts].sort((a, b) => b.startAt - a.startAt)[0];
        return {
          _id: c._id,
          code: c.code,
          name: c.name,
          company: c.company,
          status: c.status,
          profileId: c.profileId,
          profileName: profiles.get(c.profileId) ?? "—",
          sellerName: name(c.sellerId) ?? "—",
          pmName: name(c.pmId),
          firstEngagementAt: c.firstEngagementAt,
          contractCount: contracts.length,
          openContractCount: open.length,
          relationship: latest?.relationship,
          engagement: latest?.engagement,
          expectedThisMonthCents: sum((f) => f.expectedThisMonthCents),
          atRiskCents: sum((f) => f.atRiskCents),
          ...(() => {
            const t = periodTotals(plans.flatMap((p) => p.ledger));
            const pools = poolsOf(plans.flatMap((p) => p.ledger));
            return { releasedCents: t.releasedCents - t.refundedAfterReleaseCents, inReviewCents: pools.review, pendingCents: pools.pending };
          })(),
          hasManualForecast: plans.some((p) => p.forecast.source === "manual"),
        };
      }),
    );

    const q = args.search?.trim().toLowerCase();
    const filtered = rows.filter(
      (r) =>
        (!args.status || r.status === args.status) &&
        (!args.profileId || r.profileId === args.profileId) &&
        (!q || [r.code, r.name, r.company ?? "", r.sellerName].some((x) => x.toLowerCase().includes(q))),
    );
    return {
      rows: filtered,
      kpis: {
        total: rows.length,
        active: rows.filter((r) => r.status === "active").length,
        trial: rows.filter((r) => r.status === "trial").length,
        expectedThisMonthCents: rows.reduce((s, r) => s + r.expectedThisMonthCents, 0),
        atRiskCents: rows.reduce((s, r) => s + r.atRiskCents, 0),
      },
    };
  },
});

// ── Client details (PAGE-CLIENT-DETAIL-01) ──────────────────────────────────

export const get = authedQuery({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => {
    const client = await loadClient(ctx, ctx.viewer, clientId);
    const lead = await ctx.db.get(client.leadId);
    const profile = await ctx.db.get(client.profileId);
    const contracts = (
      await ctx.db
        .query("contracts")
        .withIndex("by_client", (q) => q.eq("clientId", clientId))
        .collect()
    ).sort((a, b) => b.startAt - a.startAt);
    const projects = await ctx.db
      .query("projects")
      .withIndex("by_client", (q) => q.eq("clientId", clientId))
      .collect();
    const activity = await ctx.db
      .query("auditEvents")
      .withIndex("by_client", (q) => q.eq("clientId", clientId))
      .order("desc")
      .take(100);
    const name = await userNames(ctx, [
      client.sellerId,
      client.pmId,
      lead?.ownerId,
      ...contracts.map((k) => k.ownerId),
      ...projects.flatMap((p) => [p.pmId, p.leadEditorId]),
    ]);

    const now = Date.now();
    const paid = await profilePaidOut(ctx, client.profileId);
    const seesLedger = ctx.viewer.can("finance.read");
    const contractRows = await Promise.all(
      contracts.map(async (k) => {
        const plan = await contractPlan(ctx, k);
        const terms = k.billing === "hourly" ? termsAt(k, await ratesOf(ctx, k._id), mondayOf(now)) : undefined;
        const money = contractMoney(plan.ledger, paid);
        const milestones = plan.milestones
          .sort((a, b) => a.position - b.position)
          .map((m) => ({ ...m, ...milestoneForecast(m, now, plan.timing), money: milestoneState(m, plan.ledger, paid) }));
        const weeks = plan.weeks
          .sort((a, b) => b.weekStart - a.weekStart)
          .map((w) => ({ ...w, billableMinutes: w.billableMinutes ?? w.minutes, state: weekState(w, plan.ledger, now, plan.timing, paid) }));
        const live = milestones.filter((m) => !m.cancelledAt);
        const plannedCents = live.reduce((t, m) => t + m.amountCents, 0);
        // Contract value: the agreed price, or what's been planned/logged when that's higher.
        const valueCents =
          k.billing === "fixed" ? Math.max(k.agreedValueCents ?? 0, plannedCents) : weeks.reduce((t, w) => t + w.amountCents, 0);
        // Outstanding: work agreed or logged that hasn't been released yet. Ended contracts
        // keep only what was delivered (cancelled scope is no longer owed).
        const outstandingCents =
          k.billing === "fixed"
            ? k.status === "ended"
              ? live.reduce((t, m) => t + m.money.remainingCents, 0)
              : Math.max(0, valueCents - money.releasedCents)
            : weeks.reduce((t, w) => t + Math.max(0, w.amountCents - w.state.releasedCents), 0);
        return {
          ...k,
          currentRateCents: terms?.rateCents,
          currentLimitMinutes: terms?.limitMinutes,
          money: { ...money, valueCents, outstandingCents },
          itemCount: k.billing === "fixed" ? live.length : weeks.length,
          ledger: plan.ledger,
          forecast: plan.forecast,
          milestones,
          weeks,
        };
      }),
    );
    const totals = contractRows.reduce(
      (t, k) => ({
        expectedThisMonthCents: t.expectedThisMonthCents + k.forecast.expectedThisMonthCents,
        atRiskCents: t.atRiskCents + k.forecast.atRiskCents,
        plannedCents: t.plannedCents + k.forecast.plannedTotalCents,
      }),
      { expectedThisMonthCents: 0, atRiskCents: 0, plannedCents: 0 },
    );
    return {
      client,
      profileName: profile?.name ?? "—",
      sellerName: name(client.sellerId) ?? "—",
      pmName: name(client.pmId),
      lead: lead
        ? {
            _id: lead._id,
            code: lead.code,
            ownerName: name(lead.ownerId),
            opportunity: lead.opportunity,
          }
        : null,
      // Raw ledger events go only to Finance roles; others see the derived stages.
      contracts: contractRows.map(({ ledger, ...k }) => ({
        ...k,
        ownerName: name(k.ownerId ?? client.pmId),
        transactions: seesLedger
          ? ledger
              .sort((a, b) => b.effectiveAt - a.effectiveAt || b.postedAt - a.postedAt)
              .map((e) => ({
                _id: e._id,
                code: e.code,
                kind: e.kind,
                category: e.category,
                amountCents: e.amountCents,
                effectiveAt: e.effectiveAt,
                sourceRef: e.sourceRef,
                reversal: Boolean(e.reversesId),
                item: e.milestoneId
                  ? k.milestones.find((m) => m._id === e.milestoneId)?.title
                  : e.hourlyWeekId
                    ? `Week of ${new Date(k.weeks.find((w) => w._id === e.hourlyWeekId)?.weekStart ?? 0).toISOString().slice(0, 10)}`
                    : undefined,
              }))
          : [],
      })),
      // One summary for the whole client, summed from the same per-contract figures.
      summary: contractRows.reduce(
        (t, k) => ({
          earnedCents: t.earnedCents + k.money.earnedCents,
          inEscrowCents: t.inEscrowCents + k.money.inEscrowCents,
          inReviewCents: t.inReviewCents + k.money.inReviewCents,
          pendingCents: t.pendingCents + k.money.pendingCents,
          availableCents: t.availableCents + k.money.availableCents,
          paidOutCents: t.paidOutCents + k.money.paidOutCents,
          outstandingCents: t.outstandingCents + k.money.outstandingCents,
          refundedCents: t.refundedCents + k.money.refundedCents,
          feesCents: t.feesCents + k.money.feesCents,
          fixedEarnedCents: t.fixedEarnedCents + (k.billing === "fixed" ? k.money.earnedCents : 0),
          hourlyEarnedCents: t.hourlyEarnedCents + (k.billing === "hourly" ? k.money.earnedCents : 0),
        }),
        {
          earnedCents: 0, inEscrowCents: 0, inReviewCents: 0, pendingCents: 0, availableCents: 0, paidOutCents: 0,
          outstandingCents: 0, refundedCents: 0, feesCents: 0, fixedEarnedCents: 0, hourlyEarnedCents: 0,
        },
      ),
      seesLedger,
      projects: projects.map((p) => ({
        _id: p._id,
        code: p.code,
        title: p.title,
        stage: p.stage,
        dueAt: p.dueAt,
        contractId: p.contractId,
        pmName: name(p.pmId),
        leadEditorName: name(p.leadEditorId),
      })),
      activity,
      totals,
      releasedCents: (() => {
        const t = periodTotals(contractRows.flatMap((k) => k.ledger));
        return t.releasedCents - t.refundedAfterReleaseCents;
      })(),
      canWrite: ctx.viewer.can("clients.write"),
      canPlan: canPlanBilling(ctx.viewer),
    };
  },
});

// ── Client profile ──────────────────────────────────────────────────────────

const contactValidator = v.object({
  email: v.optional(v.string()),
  phone: v.optional(v.string()),
  whatsapp: v.optional(v.string()),
  linkedin: v.optional(v.string()),
  website: v.optional(v.string()),
  youtube: v.optional(v.string()),
  timezone: v.optional(v.string()),
  preferredChannel: v.optional(v.string()),
});

export const updateProfile = authedMutation({
  args: {
    clientId: v.id("clients"),
    name: v.string(),
    company: v.optional(v.string()),
    status: clientStatusValidator,
    pmId: v.optional(v.id("users")),
    contact: contactValidator,
    notes: v.optional(v.string()),
    // Owner only: seller credit and first engagement date, fixed at conversion.
    sellerId: v.optional(v.id("users")),
    firstEngagementAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("clients.write");
    const client = await loadClient(ctx, ctx.viewer, args.clientId);
    const origin: { sellerId?: Id<"users">; firstEngagementAt?: number } = {};
    if (args.sellerId && args.sellerId !== client.sellerId) origin.sellerId = args.sellerId;
    if (args.firstEngagementAt !== undefined && args.firstEngagementAt !== client.firstEngagementAt) origin.firstEngagementAt = args.firstEngagementAt;
    if (Object.keys(origin).length) {
      if (!ctx.viewer.isOwner) fail("Only the Owner can change the seller credit or first engagement date.");
      if (origin.sellerId && !(await ctx.db.get(origin.sellerId))) fail("Choose a seller.");
    }
    const name = args.name.trim();
    if (!name) fail("Enter the client name.");
    for (const key of ["linkedin", "website", "youtube"] as const) validateUrl(args.contact[key]);
    const email = args.contact.email?.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(`"${email}" isn't a valid email.`);
    if (args.pmId) {
      const pm = await ctx.db.get(args.pmId);
      if (args.pmId !== client.pmId && (!pm || pm.status !== "active" || !pm.roles.includes("pm"))) fail("Choose an active PM.");
    }
    const contact = Object.fromEntries(
      Object.entries(args.contact)
        .map(([k, val]) => [k, typeof val === "string" ? val.trim() : val])
        .filter(([, val]) => val),
    );
    const patch = {
      name,
      company: args.company?.trim() || undefined,
      status: args.status,
      pmId: args.pmId,
      contact,
      notes: args.notes?.trim() || undefined,
      ...origin,
    };
    await ctx.db.patch(client._id, patch);
    const changed = (Object.keys(patch) as (keyof typeof patch)[]).filter(
      (k) => JSON.stringify(client[k] ?? null) !== JSON.stringify(patch[k] ?? null),
    );
    if (changed.length) {
      await audit(ctx, ctx.viewer.user, {
        action: "client.updated",
        entityType: "client",
        entityId: client._id,
        entityCode: client.code,
        clientId: client._id,
        summary: `${client.code}: updated ${changed.join(", ")}`,
        before: Object.fromEntries(changed.map((k) => [k, client[k]])),
        after: Object.fromEntries(changed.map((k) => [k, patch[k]])),
        override: Object.keys(origin).length > 0,
      });
    }
    return null;
  },
});

// ── Contracts ───────────────────────────────────────────────────────────────

const contractInput = {
  title: v.string(),
  engagement: engagementValidator,
  billing: contractBillingValidator,
  relationship: relationshipValidator,
  agreedValueCents: v.optional(v.number()),
  hourlyRateCents: v.optional(v.number()),
  expectedThisMonthCents: v.optional(v.number()),
  startAt: v.number(),
  deadlineAt: v.optional(v.number()),
  scope: v.optional(v.string()),
  upworkContractUrl: v.optional(v.string()),
  ownerId: v.optional(v.id("users")), // responsible staff
  weeklyLimitMinutes: v.optional(v.number()), // hourly only
};

function cleanContract(args: {
  title: string;
  engagement: Doc<"contracts">["engagement"];
  billing: Doc<"contracts">["billing"];
  relationship: Doc<"contracts">["relationship"];
  agreedValueCents?: number;
  hourlyRateCents?: number;
  expectedThisMonthCents?: number;
  startAt: number;
  deadlineAt?: number;
  scope?: string;
  upworkContractUrl?: string;
  ownerId?: Id<"users">;
  weeklyLimitMinutes?: number;
}) {
  const title = args.title.trim();
  if (!title) fail("Enter the contract title.");
  validateMoney("Agreed value", args.agreedValueCents);
  validateMoney("Hourly rate", args.hourlyRateCents);
  validateMoney("Expected this month", args.expectedThisMonthCents);
  validateUrl(args.upworkContractUrl);
  const free = args.engagement === "free_trial";
  if (!free && args.billing === "fixed" && !args.agreedValueCents) fail("Fixed-price contracts need the agreed value.");
  if (!free && args.billing === "hourly" && !args.hourlyRateCents) fail("Hourly contracts need the hourly rate.");
  if (args.deadlineAt !== undefined && args.deadlineAt < args.startAt) fail("The deadline can't be before the start date.");
  if (args.weeklyLimitMinutes !== undefined && (!Number.isInteger(args.weeklyLimitMinutes) || args.weeklyLimitMinutes <= 0 || args.weeklyLimitMinutes > 168 * 60)) {
    fail("The weekly limit must be between 1 and 168 hours.");
  }
  return {
    title,
    engagement: args.engagement,
    billing: args.billing,
    relationship: args.relationship,
    agreedValueCents: args.billing === "fixed" ? (free ? 0 : args.agreedValueCents) : undefined,
    hourlyRateCents: args.billing === "hourly" ? (free ? 0 : args.hourlyRateCents) : undefined,
    expectedThisMonthCents: free ? 0 : args.expectedThisMonthCents,
    startAt: args.startAt,
    deadlineAt: args.deadlineAt,
    scope: args.scope?.trim() || undefined,
    upworkContractUrl: args.upworkContractUrl?.trim() || undefined,
    ownerId: args.ownerId,
    weeklyLimitMinutes: args.billing === "hourly" ? args.weeklyLimitMinutes : undefined,
  };
}

async function assertOwner(ctx: QueryCtx, ownerId: Id<"users"> | undefined) {
  if (!ownerId) return;
  const u = await ctx.db.get(ownerId);
  if (!u || u.status !== "active" || !u.roles.some((r) => r === "owner" || r === "buh" || r === "pm" || r === "bidder")) {
    fail("Choose an active Owner, BUH, PM or seller as the responsible person.");
  }
}

// Add another contract for an existing client (repeat business, trial → actual).
export const addContract = authedMutation({
  args: { clientId: v.id("clients"), ...contractInput },
  handler: async (ctx, { clientId, ...input }) => {
    ctx.viewer.require("clients.write");
    const client = await loadClient(ctx, ctx.viewer, clientId);
    const fields = cleanContract(input);
    await assertOwner(ctx, fields.ownerId);
    const code = await nextCode(ctx, "CTR", { yearly: true });
    const contractId = await ctx.db.insert("contracts", {
      ...fields,
      ownerId: fields.ownerId ?? client.pmId,
      code,
      clientId,
      status: "initial_planning",
      createdBy: ctx.viewer.user._id,
      trialOutcome: fields.engagement === "actual_contract" ? undefined : "pending",
    });
    // A new contract revives an idle client; a trial client becomes active on an actual contract.
    const nextStatus =
      fields.engagement === "actual_contract"
        ? client.status === "on_hold" ? "on_hold" : "active"
        : client.status === "inactive" || client.status === "ended" ? "trial" : client.status;
    if (nextStatus !== client.status) await ctx.db.patch(clientId, { status: nextStatus });
    await audit(ctx, ctx.viewer.user, {
      action: "contract.created",
      entityType: "contract",
      entityId: contractId,
      entityCode: code,
      clientId,
      summary: `${client.code}: added contract ${code} — ${fields.title}`,
      after: fields,
    });
    return { contractId, code };
  },
});

export const updateContract = authedMutation({
  args: {
    contractId: v.id("contracts"),
    ...contractInput,
    reason: v.optional(v.string()), // asked for on major edits (value, rate, dates)
  },
  handler: async (ctx, { contractId, reason, ...input }) => {
    ctx.viewer.require("clients.write");
    const { contract, client } = await loadContract(ctx, ctx.viewer, contractId);
    const owner = ctx.viewer.isOwner;
    // Each lock below holds for everyone but the Owner, whose edit is flagged as an override.
    let override = false;
    const lock = (locked: boolean, message: string) => {
      if (!locked) return;
      if (!owner) fail(message);
      override = true;
    };
    lock(contract.status === "ended", "This contract has ended. Add a new contract instead.");
    const fields = cleanContract(input);
    if (fields.ownerId !== contract.ownerId) await assertOwner(ctx, fields.ownerId);
    const plan = await contractPlan(ctx, contract);
    lock(fields.billing !== contract.billing && Boolean(plan.milestones.length || plan.weeks.length), "Billing type can't change once milestones or hourly weeks exist.");
    // Once hours exist, rate and limit change only with an effective date, so
    // weeks already worked keep their terms. The Owner's base-rate edit re-prices unbilled weeks.
    const termsChanged = fields.hourlyRateCents !== contract.hourlyRateCents || fields.weeklyLimitMinutes !== contract.weeklyLimitMinutes;
    lock(plan.weeks.length > 0 && termsChanged, "Hours are already logged. Use “Change rate” with an effective date instead.");
    const major = (["agreedValueCents", "hourlyRateCents", "startAt", "deadlineAt", "engagement", "billing"] as const).some(
      (k) => JSON.stringify(contract[k] ?? null) !== JSON.stringify(fields[k] ?? null),
    );
    if (major && !reason?.trim() && !owner) fail("Give a reason for changing the value, rate, type or dates.");
    const patch = { ...fields };
    await ctx.db.patch(contractId, patch);
    if (owner && termsChanged && plan.weeks.length) {
      const updated = { ...contract, ...patch };
      const rates = await ratesOf(ctx, contractId);
      for (const w of plan.weeks) {
        if (weekState(w, plan.ledger, Date.now(), plan.timing).billed) continue;
        const terms = termsAt(updated, rates, w.weekStart);
        const billableMinutes = terms.limitMinutes !== undefined ? Math.min(w.minutes, terms.limitMinutes) : w.minutes;
        await ctx.db.patch(w._id, { rateCents: terms.rateCents, limitMinutes: terms.limitMinutes, billableMinutes, amountCents: Math.round((billableMinutes / 60) * terms.rateCents) });
      }
    }
    const changed = (Object.keys(patch) as (keyof typeof patch)[]).filter(
      (k) => JSON.stringify(contract[k] ?? null) !== JSON.stringify(patch[k] ?? null),
    );
    if (changed.length) {
      await audit(ctx, ctx.viewer.user, {
        action: "contract.updated",
        entityType: "contract",
        entityId: contractId,
        entityCode: contract.code,
        clientId: client._id,
        summary: `${contract.code}: updated ${changed.join(", ")}`,
        before: Object.fromEntries(changed.map((k) => [k, contract[k]])),
        after: Object.fromEntries(changed.map((k) => [k, patch[k]])),
        reason: reason?.trim() || undefined,
        override,
      });
    }
    return null;
  },
});

// Ending a contract stops future plans only. Money already earned or in the
// pipeline is untouched — that lives in the verified ledger (SRS §4.6).
// Delivered milestones and logged weeks stay as receivables.
type Closure = {
  endKind: "completed" | "terminated";
  reason: string;
  closedAt?: number; // effective closure date; default now
  deliveredScope?: string;
  cancelledScope?: string;
  unsettledNote?: string;
  clientRating?: number;
  clientFeedback?: string;
  internalNotes?: string;
  opportunity?: "unchanged" | "at_risk" | "lost";
  keepClientActive?: boolean;
};

export async function endContractInternal(
  ctx: MutationCtx & { viewer: { user: Doc<"users"> } },
  contract: Doc<"contracts">,
  client: Doc<"clients">,
  c: Closure,
) {
  const now = Date.now();
  const closedAt = c.closedAt ?? now;
  const opportunity = c.opportunity ?? "unchanged";
  const clean = (x?: string) => x?.trim() || undefined;
  await ctx.db.patch(contract._id, {
    status: "ended",
    endedAt: closedAt,
    endKind: c.endKind,
    endReason: c.reason,
    pausedAt: undefined,
    closure: {
      deliveredScope: clean(c.deliveredScope),
      cancelledScope: clean(c.cancelledScope),
      unsettledNote: clean(c.unsettledNote),
      clientRating: c.clientRating,
      clientFeedback: clean(c.clientFeedback),
      internalNotes: clean(c.internalNotes),
      opportunity,
      recordedAt: now,
      recordedBy: ctx.viewer.user._id,
    },
  });
  const milestones = await ctx.db
    .query("milestones")
    .withIndex("by_contract", (q) => q.eq("contractId", contract._id))
    .collect();
  let cancelled = 0;
  for (const m of milestones) {
    // Submitted, approved or delivered work is still owed; only unperformed work stops.
    if (m.cancelledAt || m.readiness === "delivered" || m.submittedAt || m.approvedAt) continue;
    await ctx.db.patch(m._id, { cancelledAt: now, cancelReason: `Contract ${c.endKind}: ${c.reason}`, forecastUpdatedAt: now });
    cancelled++;
  }
  // Remaining client opportunity: Lost or At Risk is potential, never an accounting loss.
  if (opportunity !== "unchanged") {
    const lead = await ctx.db.get(client.leadId);
    if (lead?.opportunity && lead.opportunity.status === "open") {
      const next =
        opportunity === "lost"
          ? { ...lead.opportunity, status: "lost" as const, lostReason: `Contract ${contract.code} ${c.endKind}: ${c.reason}`, atRisk: undefined, atRiskReason: undefined }
          : { ...lead.opportunity, atRisk: true, atRiskReason: `Contract ${contract.code} ${c.endKind}: ${c.reason}` };
      const versioned = { ...next, version: lead.opportunity.version + 1, updatedAt: now, updatedBy: ctx.viewer.user._id };
      await ctx.db.patch(lead._id, { opportunity: versioned });
      if (opportunity === "lost") await snapshotOpportunity(ctx, lead, versioned, "lost", ctx.viewer.user._id);
    }
  }
  // Closing a contract doesn't have to close the relationship.
  const others = await ctx.db
    .query("contracts")
    .withIndex("by_client", (q) => q.eq("clientId", client._id))
    .collect();
  const stillOpen = others.some((k) => k._id !== contract._id && k.status !== "ended");
  const idle = !stillOpen && !c.keepClientActive && client.status !== "ended" && client.status !== "inactive";
  if (idle) await ctx.db.patch(client._id, { status: "inactive" });
  await audit(ctx, ctx.viewer.user, {
    action: c.endKind === "terminated" ? "contract.terminated" : "contract.completed",
    entityType: "contract",
    entityId: contract._id,
    entityCode: contract.code,
    clientId: client._id,
    summary: `${contract.code} ${c.endKind} effective ${new Date(closedAt).toISOString().slice(0, 10)}; ${cancelled} unperformed milestone(s) cancelled${opportunity !== "unchanged" ? `; opportunity ${opportunity === "lost" ? "lost" : "at risk"}` : ""}${idle ? "; client set inactive" : ""}`,
    reason: c.reason,
    after: { closedAt, deliveredScope: clean(c.deliveredScope), cancelledScope: clean(c.cancelledScope), clientRating: c.clientRating },
    override: contract.status === "ended", // Owner re-recorded an existing closure
  });
  return { cancelled };
}

export const endContract = authedMutation({
  args: {
    contractId: v.id("contracts"),
    endKind: v.union(v.literal("completed"), v.literal("terminated")),
    reason: v.string(),
    closedAt: v.optional(v.number()),
    deliveredScope: v.optional(v.string()),
    cancelledScope: v.optional(v.string()),
    unsettledNote: v.optional(v.string()),
    clientRating: v.optional(v.number()),
    clientFeedback: v.optional(v.string()),
    internalNotes: v.optional(v.string()),
    opportunity: v.optional(v.union(v.literal("unchanged"), v.literal("at_risk"), v.literal("lost"))),
    keepClientActive: v.optional(v.boolean()),
  },
  handler: async (ctx, { contractId, ...c }) => {
    ctx.viewer.require("clients.write");
    const { contract, client } = await loadContract(ctx, ctx.viewer, contractId);
    // The Owner may re-record the closure of an ended contract (date, kind, notes).
    if (contract.status === "ended" && !ctx.viewer.isOwner) fail("This contract has already ended.");
    if (!c.reason.trim()) fail("Give a reason for ending the contract.");
    if (c.closedAt !== undefined) {
      if (c.closedAt > Date.now()) fail("The closure date can't be in the future.");
      if (c.closedAt < contract.startAt) fail("The closure date can't be before the contract started.");
    }
    if (c.clientRating !== undefined && (!Number.isInteger(c.clientRating) || c.clientRating < 1 || c.clientRating > 5)) {
      fail("Client rating is 1 to 5 stars.");
    }
    return await endContractInternal(ctx, contract, client, { ...c, reason: c.reason.trim() });
  },
});

// Trial outcome. Rejected → the lead's post-trial opportunity becomes Lost
// Potential (never a financial loss) and the trial contract ends.
export const setTrialOutcome = authedMutation({
  args: {
    contractId: v.id("contracts"),
    outcome: v.union(v.literal("approved"), v.literal("rejected")),
    note: v.optional(v.string()),
  },
  handler: async (ctx, { contractId, outcome, note }) => {
    ctx.viewer.require("clients.write");
    const { contract, client } = await loadContract(ctx, ctx.viewer, contractId);
    if (contract.engagement === "actual_contract") fail("Only trial contracts have a trial outcome.");
    const recorded = Boolean(contract.trialOutcome && contract.trialOutcome !== "pending");
    if (recorded && !ctx.viewer.isOwner) {
      fail(`The trial outcome is already recorded as ${contract.trialOutcome}.`);
    }
    if (contract.trialOutcome === outcome) return null;
    await ctx.db.patch(contractId, { trialOutcome: outcome });
    await audit(ctx, ctx.viewer.user, {
      action: `contract.trial_${outcome}`,
      entityType: "contract",
      entityId: contractId,
      entityCode: contract.code,
      clientId: client._id,
      summary: `${contract.code}: trial ${outcome}${recorded ? ` (was ${contract.trialOutcome})` : ""}`,
      reason: note?.trim() || undefined,
      override: recorded,
    });
    if (outcome === "rejected") {
      const lead = await ctx.db.get(client.leadId);
      if (lead?.opportunity && lead.opportunity.status !== "lost") {
        const opportunity = {
          ...lead.opportunity,
          status: "lost" as const,
          lostReason: "Trial rejected",
          version: lead.opportunity.version + 1,
          updatedAt: Date.now(),
          updatedBy: ctx.viewer.user._id,
        };
        await ctx.db.patch(lead._id, { opportunity });
        await snapshotOpportunity(ctx, lead, opportunity, "lost", ctx.viewer.user._id);
        await ctx.db.insert("leadActivities", {
          leadId: lead._id,
          at: Date.now(),
          byId: ctx.viewer.user._id,
          type: "system",
          stage: lead.stage,
          summary: `Trial ${contract.code} rejected — opportunity marked Lost Potential (not a financial loss)`,
        });
      }
      if (contract.status !== "ended") {
        await endContractInternal(ctx, { ...contract, trialOutcome: outcome }, client, { endKind: "completed", reason: "Trial rejected by client" });
      }
    } else if (client.status === "trial") {
      await ctx.db.patch(client._id, { status: "active" });
    }
    return null;
  },
});
