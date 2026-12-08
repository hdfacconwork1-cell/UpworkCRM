import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { audit, fail, nextCode, profileScope } from "./lib/core";
import { authedMutation, authedQuery } from "./lib/functions";
import {
  canCorrectOriginals,
  loadScoped,
  netConnects,
  requireProfileAccess,
  resolveSeller,
  validateConnects,
  validateMoney,
  validateUrl,
} from "./lib/sales";
import {
  bidSourceValidator,
  boostStatusValidator,
  clientStatsValidator,
  jobAvailabilityValidator,
  proposalStatusValidator,
} from "./schema";

const REPLIED = new Set(["client_replied", "interviewed", "hired"]);

async function decorate(ctx: QueryCtx, bids: Doc<"bids">[]) {
  const names = new Map<string, string>();
  const nameOf = async (id: Id<"users"> | Id<"upworkProfiles">) => {
    if (!names.has(id)) {
      const doc = await ctx.db.get(id);
      names.set(id, doc?.name ?? "—");
    }
    return names.get(id)!;
  };
  const rows = [];
  for (const b of bids) {
    const lead = b.leadId ? await ctx.db.get(b.leadId) : null;
    rows.push({
      ...b,
      profileName: await nameOf(b.profileId),
      bidderName: await nameOf(b.bidderId),
      netConnects: netConnects(b),
      lead: lead ? { _id: lead._id, code: lead.code } : null,
    });
  }
  return rows;
}

export const list = authedQuery({
  args: {
    from: v.optional(v.number()),
    to: v.optional(v.number()),
    profileId: v.optional(v.id("upworkProfiles")),
    bidderId: v.optional(v.id("users")),
    source: v.optional(bidSourceValidator),
    proposalStatus: v.optional(proposalStatusValidator),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("bids.read");
    const scope = await profileScope(ctx, ctx.viewer.user);
    let bids = await ctx.db
      .query("bids")
      .withIndex("by_submitted", (q) => {
        const lower = args.from !== undefined ? q.gte("submittedAt", args.from) : q;
        return args.to !== undefined ? lower.lte("submittedAt", args.to) : lower;
      })
      .order("desc")
      .collect();
    const term = args.search?.trim().toLowerCase();
    bids = bids.filter(
      (b) =>
        (scope === "all" || scope.has(b.profileId)) &&
        (!args.profileId || b.profileId === args.profileId) &&
        (!args.bidderId || b.bidderId === args.bidderId) &&
        (!args.source || b.source === args.source) &&
        (!args.proposalStatus || b.proposalStatus === args.proposalStatus) &&
        (!term ||
          b.code.toLowerCase().includes(term) ||
          (b.jobTitle ?? "").toLowerCase().includes(term) ||
          b.jobUrl.toLowerCase().includes(term)),
    );
    const rows = await decorate(ctx, bids);
    const count = (pred: (b: Doc<"bids">) => boolean) => bids.filter(pred).length;
    const total = bids.length;
    const viewed = count((b) => b.proposalStatus !== "not_viewed");
    const replied = count((b) => REPLIED.has(b.proposalStatus));
    const interviews = count(
      (b) => b.proposalStatus === "interviewed" || b.proposalStatus === "hired",
    );
    const hires = count((b) => b.proposalStatus === "hired");
    return {
      rows,
      kpis: {
        total,
        netConnects: bids.reduce((s, b) => s + netConnects(b), 0),
        viewed,
        replied,
        interviews,
        hires,
        responseRate: total ? replied / total : 0,
        hireRate: total ? hires / total : 0,
      },
    };
  },
});

export const get = authedQuery({
  args: { bidId: v.id("bids") },
  handler: async (ctx, { bidId }) => {
    ctx.viewer.require("bids.read");
    const bid = await loadScoped(ctx, ctx.viewer, "bids", bidId);
    return (await decorate(ctx, [bid]))[0];
  },
});

const originalFields = {
  profileId: v.id("upworkProfiles"),
  submittedAt: v.number(),
  applyAs: v.union(v.literal("agency"), v.literal("individual")),
  source: bidSourceValidator,
  jobUrl: v.string(),
  jobTitle: v.optional(v.string()),
  estimatedBudgetCents: v.optional(v.number()),
  baseConnects: v.number(),
  boostedConnects: v.number(),
};

const mutableFields = {
  proposalStatus: proposalStatusValidator,
  boostStatus: boostStatusValidator,
  jobAvailability: jobAvailabilityValidator,
  refundedConnects: v.number(),
  creditedConnects: v.number(),
  clientStats: clientStatsValidator,
};

export const create = authedMutation({
  args: { ...originalFields, ...mutableFields, bidderId: v.optional(v.id("users")) },
  handler: async (ctx, args) => {
    ctx.viewer.require("bids.write");
    await requireProfileAccess(ctx, ctx.viewer, args.profileId);
    const bidderId = await resolveSeller(ctx, ctx.viewer, args.bidderId);
    validateUrl(args.jobUrl, true);
    validateMoney("Estimated budget", args.estimatedBudgetCents);
    validateConnects(args);
    const code = await nextCode(ctx, "BID", { yearly: true });
    const { bidderId: _ignored, ...rest } = args;
    const bidId = await ctx.db.insert("bids", {
      ...rest,
      jobUrl: args.jobUrl.trim(),
      jobTitle: args.jobTitle?.trim() || undefined,
      code,
      bidderId,
      createdBy: ctx.viewer.user._id,
    });
    await audit(ctx, ctx.viewer.user, {
      action: "bid.created",
      entityType: "bid",
      entityId: bidId,
      entityCode: code,
      summary: `Bid ${code} submitted${args.jobTitle ? `: ${args.jobTitle}` : ""}`,
      after: { ...rest, bidderId },
    });
    return bidId;
  },
});

// Bidders update statuses, confirmed Connects adjustments and client stats.
export const update = authedMutation({
  args: { bidId: v.id("bids"), ...mutableFields },
  handler: async (ctx, { bidId, ...patch }) => {
    ctx.viewer.require("bids.write");
    const bid = await loadScoped(ctx, ctx.viewer, "bids", bidId);
    validateConnects({ ...bid, ...patch });
    await applyPatch(ctx, ctx.viewer.user, bid, patch, "bid.updated");
    return null;
  },
});

// Inline status change from the Bid Management table.
export const setStatus = authedMutation({
  args: {
    bidId: v.id("bids"),
    proposalStatus: v.optional(proposalStatusValidator),
    boostStatus: v.optional(boostStatusValidator),
    jobAvailability: v.optional(jobAvailabilityValidator),
  },
  handler: async (ctx, { bidId, ...patch }) => {
    ctx.viewer.require("bids.write");
    const bid = await loadScoped(ctx, ctx.viewer, "bids", bidId);
    const clean = Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== undefined),
    );
    if (Object.keys(clean).length === 0) return null;
    await applyPatch(ctx, ctx.viewer.user, bid, clean, "bid.status_changed");
    return null;
  },
});

// Owner / BUH / Admin only: correct the original submission. BUH and Admin
// give a reason; the Owner may also re-credit the seller, and the reason is optional.
export const correctOriginals = authedMutation({
  args: { bidId: v.id("bids"), ...originalFields, bidderId: v.optional(v.id("users")), reason: v.optional(v.string()) },
  handler: async (ctx, { bidId, reason, bidderId, ...patch }) => {
    ctx.viewer.require("bids.write");
    if (!canCorrectOriginals(ctx.viewer)) {
      fail("Only an Owner, BUH or Admin can correct original bid details.");
    }
    const why = reason?.trim() || undefined;
    if (!why && !ctx.viewer.isOwner) fail("Give a reason for the correction.");
    const bid = await loadScoped(ctx, ctx.viewer, "bids", bidId);
    await requireProfileAccess(ctx, ctx.viewer, patch.profileId);
    validateUrl(patch.jobUrl, true);
    validateMoney("Estimated budget", patch.estimatedBudgetCents);
    validateConnects({ ...bid, ...patch });
    const full: Partial<Doc<"bids">> = { ...patch, jobUrl: patch.jobUrl.trim(), jobTitle: patch.jobTitle?.trim() || undefined };
    if (bidderId && bidderId !== bid.bidderId) {
      if (!ctx.viewer.isOwner) fail("Only the Owner can change who is credited for a bid.");
      if (!(await ctx.db.get(bidderId))) fail("Choose a seller.");
      full.bidderId = bidderId;
      // The lead (and its client) carry the same seller credit.
      if (bid.leadId) {
        const lead = await ctx.db.get(bid.leadId);
        if (lead && lead.ownerId === bid.bidderId) await ctx.db.patch(lead._id, { ownerId: bidderId });
        const client = lead?.clientId ? await ctx.db.get(lead.clientId) : null;
        if (client && client.sellerId === bid.bidderId) await ctx.db.patch(client._id, { sellerId: bidderId });
      }
    }
    await applyPatch(ctx, ctx.viewer.user, bid, full, "bid.originals_corrected", why, ctx.viewer.isOwner);
    return null;
  },
});

async function applyPatch(
  ctx: MutationCtx,
  actor: Doc<"users">,
  bid: Doc<"bids">,
  patch: Partial<Doc<"bids">>,
  action: string,
  reason?: string,
  override?: boolean,
) {
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    const old = (bid as Record<string, unknown>)[key];
    if (JSON.stringify(old) !== JSON.stringify(value)) {
      before[key] = old;
      after[key] = value;
    }
  }
  if (Object.keys(after).length === 0) return;
  await ctx.db.patch(bid._id, patch);
  await audit(ctx, actor, {
    action,
    entityType: "bid",
    entityId: bid._id,
    entityCode: bid.code,
    summary: `${bid.code}: ${Object.keys(after).join(", ")} changed`,
    before,
    after,
    reason,
    override,
  });
}

// Bid → Lead, only once the client has replied. One lead per bid.
export const convertToLead = authedMutation({
  args: { bidId: v.id("bids") },
  handler: async (ctx, { bidId }) => {
    ctx.viewer.require("leads.write");
    const bid = await loadScoped(ctx, ctx.viewer, "bids", bidId);
    const early = !REPLIED.has(bid.proposalStatus);
    if (early && !ctx.viewer.isOwner) {
      fail("Convert to a lead once the client has replied.");
    }
    const existing = await ctx.db
      .query("leads")
      .withIndex("by_bid", (q) => q.eq("bidId", bid._id))
      .first();
    if (bid.leadId || existing) fail("This bid already has a lead.");

    const code = await nextCode(ctx, "LEAD", { yearly: true });
    const now = Date.now();
    const today = Date.UTC(
      new Date(now).getUTCFullYear(),
      new Date(now).getUTCMonth(),
      new Date(now).getUTCDate(),
    );
    const leadId = await ctx.db.insert("leads", {
      code,
      source: "bid",
      bidId: bid._id,
      profileId: bid.profileId,
      ownerId: bid.bidderId, // the bid's seller keeps the credit
      createdBy: ctx.viewer.user._id,
      leadDate: today,
      clientName: "New client",
      jobTitle: bid.jobTitle,
      jobUrl: bid.jobUrl,
      billingType: "unknown",
      estimatedBudgetCents: bid.estimatedBudgetCents,
      stage: "initial_response",
      outcome: "active",
      callStatus: bid.proposalStatus === "interviewed" ? "completed" : "no",
      jobStatus: bid.jobAvailability,
    });
    await ctx.db.patch(bid._id, { leadId });
    await ctx.db.insert("leadActivities", {
      leadId,
      at: now,
      byId: ctx.viewer.user._id,
      type: "system",
      stage: "initial_response",
      summary: `Lead created from ${bid.code} after the client replied`,
    });
    await audit(ctx, ctx.viewer.user, {
      action: "lead.created_from_bid",
      entityType: "lead",
      entityId: leadId,
      entityCode: code,
      summary: `${bid.code} → ${code}${early ? " (before a client reply)" : ""}`,
      override: early,
    });
    return leadId;
  },
});
