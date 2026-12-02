import { v } from "convex/values";
import { audit, fail, nextCode } from "./lib/core";
import { authedMutation } from "./lib/functions";
import { loadScoped, snapshotOpportunity, validateMoney } from "./lib/sales";
import {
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
    if (lead.outcome !== "won") {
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
    });
    const contractCode = await nextCode(ctx, "CTR", { yearly: true });
    await ctx.db.insert("contracts", {
      code: contractCode,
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
      summary: `${lead.code} → ${clientCode} with contract ${contractCode}`,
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
