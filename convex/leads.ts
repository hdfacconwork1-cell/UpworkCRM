import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { audit, fail, nextCode, profileScope } from "./lib/core";
import { authedMutation, authedQuery } from "./lib/functions";
import {
  loadScoped,
  netConnects,
  opportunityValue,
  snapshotOpportunity,
  requireProfileAccess,
  resolveSeller,
  validateMoney,
  validateUrl,
} from "./lib/sales";
import {
  activityTypeValidator,
  billingTypeValidator,
  callStatusValidator,
  clientStatsValidator,
  jobAvailabilityValidator,
  leadOutcomeValidator,
  leadSourceValidator,
  leadStageValidator,
  opportunityFields,
} from "./schema";

const OPEN_OUTCOMES = new Set(["active", "awaiting_reply", "on_hold"]);

function endOfTodayUtc() {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999);
}

async function followUpCounts(ctx: QueryCtx, leadId: Id<"leads">) {
  const acts = await ctx.db
    .query("leadActivities")
    .withIndex("by_lead", (q) => q.eq("leadId", leadId))
    .collect();
  const byStage: Record<string, number> = {};
  for (const a of acts) {
    if (a.type === "follow_up") byStage[a.stage] = (byStage[a.stage] ?? 0) + 1;
  }
  return { acts, byStage, total: acts.filter((a) => a.type === "follow_up").length };
}

export const list = authedQuery({
  args: {
    from: v.optional(v.number()),
    to: v.optional(v.number()),
    profileId: v.optional(v.id("upworkProfiles")),
    ownerId: v.optional(v.id("users")),
    outcome: v.optional(leadOutcomeValidator),
    source: v.optional(leadSourceValidator),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("leads.read");
    const scope = await profileScope(ctx, ctx.viewer.user);
    const term = args.search?.trim().toLowerCase();
    const leads = (
      await ctx.db
        .query("leads")
        .withIndex("by_leadDate", (q) => {
          const lower = args.from !== undefined ? q.gte("leadDate", args.from) : q;
          return args.to !== undefined ? lower.lte("leadDate", args.to) : lower;
        })
        .order("desc")
        .collect()
    ).filter(
      (l) =>
        (scope === "all" || scope.has(l.profileId)) &&
        (!args.profileId || l.profileId === args.profileId) &&
        (!args.ownerId || l.ownerId === args.ownerId) &&
        (!args.outcome || l.outcome === args.outcome) &&
        (!args.source || l.source === args.source) &&
        (!term ||
          l.code.toLowerCase().includes(term) ||
          l.clientName.toLowerCase().includes(term) ||
          (l.company ?? "").toLowerCase().includes(term) ||
          (l.jobTitle ?? "").toLowerCase().includes(term)),
    );

    const names = new Map<string, string>();
    const nameOf = async (id: Id<"users"> | Id<"upworkProfiles">) => {
      if (!names.has(id)) names.set(id, (await ctx.db.get(id))?.name ?? "—");
      return names.get(id)!;
    };
    const rows = [];
    for (const l of leads) {
      const bid = l.bidId ? await ctx.db.get(l.bidId) : null;
      const client = l.clientId ? await ctx.db.get(l.clientId) : null;
      const counts = await followUpCounts(ctx, l._id);
      rows.push({
        ...l,
        profileName: await nameOf(l.profileId),
        ownerName: await nameOf(l.ownerId),
        bidCode: bid?.code,
        clientCode: client?.code,
        followUps: counts.total,
        stageFollowUps: counts.byStage[l.stage] ?? 0,
      });
    }
    const dueBy = endOfTodayUtc();
    return {
      rows,
      kpis: {
        total: leads.length,
        open: leads.filter((l) => OPEN_OUTCOMES.has(l.outcome)).length,
        followUpsDue: leads.filter(
          (l) => OPEN_OUTCOMES.has(l.outcome) && l.nextFollowUpAt && l.nextFollowUpAt <= dueBy,
        ).length,
        won: leads.filter((l) => l.outcome === "won" || l.outcome === "converted").length,
        ghosted: leads.filter((l) => l.outcome === "ghosted").length,
      },
    };
  },
});

export const get = authedQuery({
  args: { leadId: v.id("leads") },
  handler: async (ctx, { leadId }) => {
    ctx.viewer.require("leads.read");
    const lead = await loadScoped(ctx, ctx.viewer, "leads", leadId);
    const [profile, owner] = await Promise.all([
      ctx.db.get(lead.profileId),
      ctx.db.get(lead.ownerId),
    ]);
    const bid = lead.bidId ? await ctx.db.get(lead.bidId) : null;
    const client = lead.clientId ? await ctx.db.get(lead.clientId) : null;
    const { acts, byStage } = await followUpCounts(ctx, leadId);
    const activities = [];
    for (const a of acts.sort((x, y) => y.at - x.at)) {
      activities.push({ ...a, byName: (await ctx.db.get(a.byId))?.name ?? "—" });
    }
    const versions = await ctx.db
      .query("opportunityVersions")
      .withIndex("by_lead", (q) => q.eq("leadId", leadId))
      .order("desc")
      .collect();
    const opportunityUpdatedBy = lead.opportunity
      ? (await ctx.db.get(lead.opportunity.updatedBy))?.name
      : undefined;
    return {
      ...lead,
      profileName: profile?.name ?? "—",
      ownerName: owner?.name ?? "—",
      bid: bid
        ? {
            _id: bid._id,
            code: bid.code,
            submittedAt: bid.submittedAt,
            proposalStatus: bid.proposalStatus,
            baseConnects: bid.baseConnects,
            boostedConnects: bid.boostedConnects,
            refundedConnects: bid.refundedConnects,
            creditedConnects: bid.creditedConnects,
            netConnects: netConnects(bid),
          }
        : null,
      // Bid leads read client stats from the bid; others use their own.
      stats: bid ? bid.clientStats : (lead.clientStats ?? {}),
      client: client ? { _id: client._id, code: client.code, name: client.name } : null,
      stageFollowUps: byStage,
      activities,
      opportunityValue: lead.opportunity ? opportunityValue(lead.opportunity) : null,
      opportunityUpdatedBy,
      versions,
    };
  },
});

const editableFields = {
  clientName: v.string(),
  company: v.optional(v.string()),
  jobTitle: v.optional(v.string()),
  jobUrl: v.optional(v.string()),
  billingType: billingTypeValidator,
  estimatedBudgetCents: v.optional(v.number()),
  linkedin: v.optional(v.string()),
  website: v.optional(v.string()),
  clientStats: v.optional(clientStatsValidator),
  stage: leadStageValidator,
  outcome: leadOutcomeValidator,
  callStatus: callStatusValidator,
  jobStatus: jobAvailabilityValidator,
  nextFollowUpAt: v.optional(v.number()),
  notes: v.optional(v.string()),
};

function cleanText(s: string | undefined) {
  return s?.trim() || undefined;
}

function validateLead(fields: { clientName: string; jobUrl?: string; linkedin?: string; website?: string; estimatedBudgetCents?: number }) {
  if (!fields.clientName.trim()) fail("Enter the client / lead name.");
  validateUrl(fields.jobUrl);
  validateUrl(fields.linkedin);
  validateUrl(fields.website);
  validateMoney("Estimated budget", fields.estimatedBudgetCents);
}

export const create = authedMutation({
  args: {
    ...editableFields,
    source: leadSourceValidator,
    bidId: v.optional(v.id("bids")),
    profileId: v.id("upworkProfiles"),
    ownerId: v.optional(v.id("users")),
    leadDate: v.number(),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("leads.write");
    if (args.outcome === "converted") fail("Use Convert to Client to mark a lead converted.");
    validateLead(args);
    let profileId = args.profileId;
    let ownerId: Id<"users">;
    if (args.bidId) {
      const bid = await loadScoped(ctx, ctx.viewer, "bids", args.bidId);
      const existing = await ctx.db
        .query("leads")
        .withIndex("by_bid", (q) => q.eq("bidId", bid._id))
        .first();
      if (bid.leadId || existing) fail(`${bid.code} already has a lead.`);
      profileId = bid.profileId;
      ownerId = bid.bidderId; // bid seller keeps the credit
    } else {
      if (args.source === "bid") fail("Choose the related bid, or pick Invite / Direct message.");
      ownerId = await resolveSeller(ctx, ctx.viewer, args.ownerId);
    }
    await requireProfileAccess(ctx, ctx.viewer, profileId);

    const code = await nextCode(ctx, "LEAD", { yearly: true });
    const leadId = await ctx.db.insert("leads", {
      code,
      source: args.bidId ? "bid" : args.source,
      bidId: args.bidId,
      profileId,
      ownerId,
      createdBy: ctx.viewer.user._id,
      leadDate: args.leadDate,
      clientName: args.clientName.trim(),
      company: cleanText(args.company),
      jobTitle: cleanText(args.jobTitle),
      jobUrl: cleanText(args.jobUrl),
      billingType: args.billingType,
      estimatedBudgetCents: args.estimatedBudgetCents,
      linkedin: cleanText(args.linkedin),
      website: cleanText(args.website),
      clientStats: args.bidId ? undefined : args.clientStats,
      stage: args.stage,
      outcome: args.outcome,
      callStatus: args.callStatus,
      jobStatus: args.jobStatus,
      nextFollowUpAt: args.nextFollowUpAt,
      notes: cleanText(args.notes),
    });
    if (args.bidId) await ctx.db.patch(args.bidId, { leadId });
    await ctx.db.insert("leadActivities", {
      leadId,
      at: Date.now(),
      byId: ctx.viewer.user._id,
      type: "system",
      stage: args.stage,
      summary: `Lead created (${args.source === "bid" ? "from bid" : args.source === "invite" ? "invite" : "direct message"})`,
    });
    await audit(ctx, ctx.viewer.user, {
      action: "lead.created",
      entityType: "lead",
      entityId: leadId,
      entityCode: code,
      summary: `Lead ${code} created for ${args.clientName.trim()}`,
    });
    return leadId;
  },
});

async function patchLead(
  ctx: MutationCtx,
  actor: Doc<"users">,
  lead: Doc<"leads">,
  patch: Partial<Doc<"leads">>,
  action = "lead.updated",
  isOwner = false,
) {
  if (patch.outcome === "converted" && lead.outcome !== "converted") {
    fail("Use Convert to Client to mark a lead converted.");
  }
  // The Owner may reopen a converted lead's outcome; everyone else can't.
  const reopened = lead.outcome === "converted" && Boolean(patch.outcome) && patch.outcome !== "converted";
  if (reopened && !isOwner) {
    fail("A converted lead's outcome can't be changed.");
  }
  const ownerOnly = (["profileId", "ownerId", "leadDate", "source"] as const).some(
    (k) => k in patch && patch[k] !== undefined && JSON.stringify(patch[k]) !== JSON.stringify(lead[k]),
  );
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    const old = (lead as Record<string, unknown>)[key];
    if (JSON.stringify(old) !== JSON.stringify(value)) {
      before[key] = old;
      after[key] = value;
    }
  }
  if (Object.keys(after).length === 0) return;
  await ctx.db.patch(lead._id, patch);

  // Stage and outcome changes appear in the lead's own timeline.
  const now = Date.now();
  const stage = patch.stage ?? lead.stage;
  if (patch.stage && patch.stage !== lead.stage) {
    await ctx.db.insert("leadActivities", {
      leadId: lead._id,
      at: now,
      byId: actor._id,
      type: "system",
      stage,
      summary: `Stage: ${label(lead.stage)} → ${label(patch.stage)}`,
    });
  }
  if (patch.outcome && patch.outcome !== lead.outcome) {
    await ctx.db.insert("leadActivities", {
      leadId: lead._id,
      at: now,
      byId: actor._id,
      type: "system",
      stage,
      summary: `Outcome: ${label(lead.outcome)} → ${label(patch.outcome)}`,
    });
  }
  await audit(ctx, actor, {
    action,
    entityType: "lead",
    entityId: lead._id,
    entityCode: lead.code,
    summary: `${lead.code}: ${Object.keys(after).join(", ")} changed`,
    before,
    after,
    override: reopened || ownerOnly,
  });
}

function label(s: string) {
  return s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export const update = authedMutation({
  args: {
    leadId: v.id("leads"),
    ...editableFields,
    // Owner only: attribution and origin fields fixed at creation.
    profileId: v.optional(v.id("upworkProfiles")),
    ownerId: v.optional(v.id("users")),
    leadDate: v.optional(v.number()),
  },
  handler: async (ctx, { leadId, profileId, ownerId, leadDate, ...fields }) => {
    ctx.viewer.require("leads.write");
    const lead = await loadScoped(ctx, ctx.viewer, "leads", leadId);
    validateLead(fields);
    const origin: Partial<Doc<"leads">> = {};
    if (profileId && profileId !== lead.profileId) origin.profileId = profileId;
    if (ownerId && ownerId !== lead.ownerId) origin.ownerId = ownerId;
    if (leadDate !== undefined && leadDate !== lead.leadDate) origin.leadDate = leadDate;
    if (Object.keys(origin).length) {
      if (!ctx.viewer.isOwner) fail("Only the Owner can change a lead's profile, seller or date.");
      if (origin.profileId && !(await ctx.db.get(origin.profileId))) fail("Profile not found.");
      if (origin.ownerId && !(await ctx.db.get(origin.ownerId))) fail("Choose a seller.");
    }
    await patchLead(ctx, ctx.viewer.user, lead, {
      ...origin,
      clientName: fields.clientName.trim(),
      company: cleanText(fields.company),
      jobTitle: cleanText(fields.jobTitle),
      jobUrl: cleanText(fields.jobUrl),
      billingType: fields.billingType,
      estimatedBudgetCents: fields.estimatedBudgetCents,
      linkedin: cleanText(fields.linkedin),
      website: cleanText(fields.website),
      clientStats: lead.bidId ? undefined : fields.clientStats,
      stage: fields.stage,
      outcome: fields.outcome,
      callStatus: fields.callStatus,
      jobStatus: fields.jobStatus,
      nextFollowUpAt: fields.nextFollowUpAt,
      notes: cleanText(fields.notes),
    }, "lead.updated", ctx.viewer.isOwner);
    return null;
  },
});

// Inline edits from the Lead Management table.
export const setInline = authedMutation({
  args: {
    leadId: v.id("leads"),
    outcome: v.optional(leadOutcomeValidator),
    nextFollowUpAt: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, { leadId, outcome, nextFollowUpAt }) => {
    ctx.viewer.require("leads.write");
    const lead = await loadScoped(ctx, ctx.viewer, "leads", leadId);
    const patch: Partial<Doc<"leads">> = {};
    if (outcome) patch.outcome = outcome;
    if (nextFollowUpAt !== undefined) patch.nextFollowUpAt = nextFollowUpAt ?? undefined;
    await patchLead(ctx, ctx.viewer.user, lead, patch, "lead.updated", ctx.viewer.isOwner);
    return null;
  },
});

export const logActivity = authedMutation({
  args: {
    leadId: v.id("leads"),
    type: activityTypeValidator,
    summary: v.string(),
    details: v.optional(v.string()),
    stage: v.optional(leadStageValidator), // move the lead to this stage too
    nextFollowUpAt: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("leads.write");
    if (args.type === "system") fail("Choose an activity type.");
    if (!args.summary.trim()) fail("Describe what happened.");
    const lead = await loadScoped(ctx, ctx.viewer, "leads", args.leadId);
    const patch: Partial<Doc<"leads">> = {};
    if (args.stage && args.stage !== lead.stage) patch.stage = args.stage;
    if (args.nextFollowUpAt !== undefined) patch.nextFollowUpAt = args.nextFollowUpAt ?? undefined;
    if (args.type === "call") patch.callStatus = "completed";
    if (Object.keys(patch).length) await patchLead(ctx, ctx.viewer.user, lead, patch);
    await ctx.db.insert("leadActivities", {
      leadId: lead._id,
      at: Date.now(),
      byId: ctx.viewer.user._id,
      type: args.type,
      stage: args.stage ?? lead.stage,
      summary: args.summary.trim(),
      details: cleanText(args.details),
    });
    return null;
  },
});

// ── Commercial opportunity (versioned, never booked as revenue) ────────────

export const saveOpportunity = authedMutation({
  args: { leadId: v.id("leads"), ...opportunityFields },
  handler: async (ctx, { leadId, ...fields }) => {
    ctx.viewer.require("leads.write");
    const lead = await loadScoped(ctx, ctx.viewer, "leads", leadId);
    for (const [label, n] of [
      ["Price per video", fields.unitPriceCents],
      ["One-time value", fields.oneTimeValueCents],
    ] as const) validateMoney(label, n);
    for (const [label, n] of [
      ["Quantity per month", fields.quantityPerMonth],
      ["Months", fields.months],
      ["Bulk quantity", fields.bulkQuantity],
    ] as const) {
      if (n !== undefined && (!Number.isInteger(n) || n <= 0)) fail(`${label} must be a whole number above 0.`);
    }
    if (fields.kind === "monthly" && (fields.unitPriceCents === undefined || fields.quantityPerMonth === undefined))
      fail("Monthly opportunities need a price per video and a monthly quantity.");
    if (fields.kind === "bulk" && (fields.unitPriceCents === undefined || fields.bulkQuantity === undefined))
      fail("Bulk opportunities need a price per deliverable and a quantity.");
    if (fields.kind === "one_time" && fields.oneTimeValueCents === undefined)
      fail("Enter the one-time value.");

    // Keep only the fields that belong to the chosen kind.
    const opportunity = {
      kind: fields.kind,
      unitPriceCents: fields.kind === "one_time" ? undefined : fields.unitPriceCents,
      quantityPerMonth: fields.kind === "monthly" ? fields.quantityPerMonth : undefined,
      months: fields.kind === "monthly" ? fields.months : undefined,
      bulkQuantity: fields.kind === "bulk" ? fields.bulkQuantity : undefined,
      oneTimeValueCents: fields.kind === "one_time" ? fields.oneTimeValueCents : undefined,
      evidence: fields.evidence,
      expectedStartAt: fields.expectedStartAt,
      notes: cleanText(fields.notes),
      status: lead.opportunity?.status ?? ("open" as const),
      lostReason: lead.opportunity?.lostReason,
      version: (lead.opportunity?.version ?? 0) + 1,
      updatedAt: Date.now(),
      updatedBy: ctx.viewer.user._id,
    };
    await ctx.db.patch(lead._id, { opportunity });
    await snapshotOpportunity(ctx, lead, opportunity, "saved", ctx.viewer.user._id);
    const value = opportunityValue(opportunity);
    await audit(ctx, ctx.viewer.user, {
      action: "lead.opportunity_saved",
      entityType: "lead",
      entityId: lead._id,
      entityCode: lead.code,
      summary: `${lead.code}: opportunity v${opportunity.version} saved (potential, not booked)`,
      before: lead.opportunity,
      after: { ...opportunity, ...value },
    });
    return null;
  },
});

export const setOpportunityStatus = authedMutation({
  args: {
    leadId: v.id("leads"),
    status: v.union(v.literal("lost"), v.literal("open")),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { leadId, status, reason }) => {
    ctx.viewer.require("leads.write");
    const lead = await loadScoped(ctx, ctx.viewer, "leads", leadId);
    if (!lead.opportunity) fail("Add an opportunity first.");
    if (lead.opportunity.status === status) return null;
    if (status === "lost" && !reason?.trim()) fail("Give a reason, e.g. trial rejected.");
    const opportunity = {
      ...lead.opportunity,
      status,
      lostReason: status === "lost" ? reason!.trim() : undefined,
      version: lead.opportunity.version + 1,
      updatedAt: Date.now(),
      updatedBy: ctx.viewer.user._id,
    };
    await ctx.db.patch(lead._id, { opportunity });
    await snapshotOpportunity(ctx, lead, opportunity, status === "lost" ? "lost" : "reopened", ctx.viewer.user._id);
    await ctx.db.insert("leadActivities", {
      leadId: lead._id,
      at: Date.now(),
      byId: ctx.viewer.user._id,
      type: "system",
      stage: lead.stage,
      summary:
        status === "lost"
          ? `Opportunity marked Lost Potential: ${reason!.trim()} (not a financial loss)`
          : "Opportunity reopened",
    });
    await audit(ctx, ctx.viewer.user, {
      action: status === "lost" ? "lead.opportunity_lost" : "lead.opportunity_reopened",
      entityType: "lead",
      entityId: lead._id,
      entityCode: lead.code,
      summary: `${lead.code}: opportunity ${status === "lost" ? "marked lost" : "reopened"}`,
      reason,
    });
    return null;
  },
});

