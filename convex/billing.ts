import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { audit, fail, nextCode } from "./lib/core";
import { canPlanBilling, loadContract, mondayOf, utcDay } from "./lib/delivery";
import { authedMutation } from "./lib/functions";
import { validateMoney } from "./lib/sales";
import { readinessValidator } from "./schema";
import type { Viewer } from "./lib/core";

// Billing plans (milestones, hourly weeks) are PM-owned forecasts. Nothing here
// marks money funded, released or available — only Finance does that, from
// verified Upwork records (Phase 4).

function requirePlanner(viewer: Viewer) {
  if (!canPlanBilling(viewer)) fail("Only the Owner, BUH or a PM can plan billing.");
}

function requireOpen(contract: Doc<"contracts">) {
  if (contract.status === "ended") fail("This contract has ended; its billing plan is closed.");
}

// ── Milestones (fixed price) ────────────────────────────────────────────────

const milestoneInput = {
  title: v.string(),
  amountCents: v.number(),
  projectId: v.optional(v.id("projects")),
  readiness: readinessValidator,
  pmTargetSubmitAt: v.optional(v.number()),
  notes: v.optional(v.string()),
};

export const addMilestone = authedMutation({
  args: { contractId: v.id("contracts"), ...milestoneInput },
  handler: async (ctx, { contractId, ...input }) => {
    requirePlanner(ctx.viewer);
    const { contract, client } = await loadContract(ctx, ctx.viewer, contractId);
    requireOpen(contract);
    if (contract.billing !== "fixed") fail("Hourly contracts use weekly hours, not milestones.");
    const title = input.title.trim();
    if (!title) fail("Enter the milestone title.");
    validateMoney("Milestone amount", input.amountCents);
    if (input.projectId) {
      const project = await ctx.db.get(input.projectId);
      if (!project || project.contractId !== contractId) fail("That project belongs to a different contract.");
    }
    const existing = await ctx.db
      .query("milestones")
      .withIndex("by_contract", (q) => q.eq("contractId", contractId))
      .collect();
    const code = await nextCode(ctx, "MS", { yearly: true });
    const now = Date.now();
    const milestoneId = await ctx.db.insert("milestones", {
      code,
      contractId,
      projectId: input.projectId,
      title,
      amountCents: input.amountCents,
      position: existing.length,
      readiness: input.readiness,
      pmTargetSubmitAt: input.pmTargetSubmitAt,
      notes: input.notes?.trim() || undefined,
      forecastUpdatedAt: now,
    });
    if (contract.status === "initial_planning") await ctx.db.patch(contractId, { status: "active" });
    const planned = existing.filter((m) => !m.cancelledAt).reduce((s, m) => s + m.amountCents, 0) + input.amountCents;
    const over = contract.agreedValueCents !== undefined && planned > contract.agreedValueCents;
    await audit(ctx, ctx.viewer.user, {
      action: "milestone.created",
      entityType: "milestone",
      entityId: milestoneId,
      entityCode: code,
      clientId: client._id,
      summary: `${contract.code}: milestone ${code} "${title}" planned${over ? " (plan now exceeds the agreed value)" : ""}`,
      after: input,
    });
    return { milestoneId, code, overPlanned: over };
  },
});

export const updateMilestone = authedMutation({
  args: { milestoneId: v.id("milestones"), ...milestoneInput },
  handler: async (ctx, { milestoneId, ...input }) => {
    requirePlanner(ctx.viewer);
    const m = await ctx.db.get(milestoneId);
    if (!m) fail("Milestone not found.");
    const { contract, client } = await loadContract(ctx, ctx.viewer, m.contractId);
    requireOpen(contract);
    if (m.cancelledAt) fail("This milestone was cancelled.");
    const title = input.title.trim();
    if (!title) fail("Enter the milestone title.");
    validateMoney("Milestone amount", input.amountCents);
    if (input.projectId) {
      const project = await ctx.db.get(input.projectId);
      if (!project || project.contractId !== m.contractId) fail("That project belongs to a different contract.");
    }
    const patch = {
      title,
      amountCents: input.amountCents,
      projectId: input.projectId,
      readiness: input.readiness,
      pmTargetSubmitAt: input.pmTargetSubmitAt,
      notes: input.notes?.trim() || undefined,
      forecastUpdatedAt: Date.now(),
    };
    await ctx.db.patch(milestoneId, patch);
    const changed = (["title", "amountCents", "projectId", "readiness", "pmTargetSubmitAt", "notes"] as const).filter(
      (k) => (m[k] ?? null) !== (patch[k] ?? null),
    );
    await audit(ctx, ctx.viewer.user, {
      action: "milestone.updated",
      entityType: "milestone",
      entityId: milestoneId,
      entityCode: m.code,
      clientId: client._id,
      summary: changed.length ? `${m.code}: updated ${changed.join(", ")}` : `${m.code}: forecast confirmed`,
      before: Object.fromEntries(changed.map((k) => [k, m[k]])),
      after: Object.fromEntries(changed.map((k) => [k, patch[k]])),
    });
    return null;
  },
});

export const cancelMilestone = authedMutation({
  args: { milestoneId: v.id("milestones"), reason: v.string() },
  handler: async (ctx, { milestoneId, reason }) => {
    requirePlanner(ctx.viewer);
    const m = await ctx.db.get(milestoneId);
    if (!m) fail("Milestone not found.");
    const { client } = await loadContract(ctx, ctx.viewer, m.contractId);
    if (m.cancelledAt) fail("This milestone is already cancelled.");
    if (!reason.trim()) fail("Give a reason for cancelling.");
    const now = Date.now();
    await ctx.db.patch(milestoneId, { cancelledAt: now, cancelReason: reason.trim(), forecastUpdatedAt: now });
    await audit(ctx, ctx.viewer.user, {
      action: "milestone.cancelled",
      entityType: "milestone",
      entityId: milestoneId,
      entityCode: m.code,
      clientId: client._id,
      summary: `${m.code} cancelled`,
      reason: reason.trim(),
    });
    return null;
  },
});

// ── Hourly weeks ────────────────────────────────────────────────────────────

// Log (or correct) the hours for one Monday–Sunday UTC week.
export const logHourlyWeek = authedMutation({
  args: {
    contractId: v.id("contracts"),
    weekOf: v.number(), // any day in the week; normalised to Monday UTC
    minutes: v.number(),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requirePlanner(ctx.viewer);
    const { contract, client } = await loadContract(ctx, ctx.viewer, args.contractId);
    requireOpen(contract);
    if (contract.billing !== "hourly") fail("Fixed-price contracts use milestones, not weekly hours.");
    if (!Number.isInteger(args.minutes) || args.minutes < 0 || args.minutes > 7 * 24 * 60) {
      fail("Enter the hours worked that week (0–168).");
    }
    const weekStart = mondayOf(args.weekOf);
    if (weekStart > utcDay(Date.now())) fail("You can't log hours for a future week.");
    if (weekStart < mondayOf(contract.startAt)) fail("That week is before the contract started.");
    const rateCents = contract.hourlyRateCents ?? 0;
    const amountCents = Math.round((args.minutes / 60) * rateCents);
    const existing = (
      await ctx.db
        .query("hourlyWeeks")
        .withIndex("by_contract", (q) => q.eq("contractId", contract._id).eq("weekStart", weekStart))
        .collect()
    )[0];
    const notes = args.notes?.trim() || undefined;
    if (existing) {
      await ctx.db.patch(existing._id, { minutes: args.minutes, rateCents, amountCents, notes, loggedBy: ctx.viewer.user._id });
    } else {
      await ctx.db.insert("hourlyWeeks", {
        contractId: contract._id,
        weekStart,
        minutes: args.minutes,
        rateCents,
        amountCents,
        notes,
        loggedBy: ctx.viewer.user._id,
      });
    }
    if (contract.status === "initial_planning") await ctx.db.patch(contract._id, { status: "active" });
    const weekLabel = new Date(weekStart).toISOString().slice(0, 10);
    await audit(ctx, ctx.viewer.user, {
      action: existing ? "hourly_week.corrected" : "hourly_week.logged",
      entityType: "contract",
      entityId: contract._id,
      entityCode: contract.code,
      clientId: client._id,
      summary: `${contract.code}: week of ${weekLabel} — ${(args.minutes / 60).toFixed(2)} h`,
      before: existing ? { minutes: existing.minutes } : undefined,
      after: { minutes: args.minutes, amountCents },
    });
    return { weekStart, amountCents };
  },
});
