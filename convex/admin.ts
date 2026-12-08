import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { audit, fail, type Viewer } from "./lib/core";
import { ratesOf, termsAt, weekAmount, weekState } from "./lib/contracts";
import { mondayOf } from "./lib/delivery";
import { authedMutation, authedQuery } from "./lib/functions";
import { flowFor } from "./lib/ledger";
import { DEFAULT_TIMING } from "./lib/timing";
import { readyToApprove } from "./imports";
import { expenseCategoryValidator, moneyStageValidator } from "./schema";

// Business Owner administration (full control across the CRM).
//
// Everything here is Owner-only. Deletes cascade to the records that can't
// exist without their parent, and unlink records that can. Totals, dashboards
// and reports are never stored. They are worked out again from what remains,
// so they update straight away. Every action is written to the audit trail
// as an Owner override, with a snapshot of what was removed or changed.

function requireOwner(viewer: Viewer) {
  if (!viewer.isOwner) fail("Only the Business Owner can do that.");
}

const clean = (s?: string) => s?.trim() || undefined;
const money = (c: number) => `$${(c / 100).toFixed(2)}`;

// ── Ledger ──────────────────────────────────────────────────────────────────

/** The events that go with these: their reversals and linked clearings/fees, and theirs. */
async function eventClosure(ctx: QueryCtx, ids: Id<"financialEvents">[]) {
  const out = new Map<Id<"financialEvents">, Doc<"financialEvents">>();
  const queue = [...ids];
  while (queue.length) {
    const id = queue.pop()!;
    if (out.has(id)) continue;
    const e = await ctx.db.get(id);
    if (!e) continue;
    out.set(id, e);
    for (const r of await ctx.db.query("financialEvents").withIndex("by_reverses", (q) => q.eq("reversesId", id)).collect()) queue.push(r._id);
    for (const d of await ctx.db.query("financialEvents").withIndex("by_related", (q) => q.eq("relatedEventId", id)).collect()) queue.push(d._id);
  }
  return [...out.values()];
}

/**
 * Hard-deletes ledger events with everything tied to them. Refund cases they
 * settled go back to "requested"; import rows they came from go back to
 * "matched" so they can be approved again or rejected.
 */
async function purgeEvents(ctx: MutationCtx, ids: Id<"financialEvents">[], opts: { keepRefundCase?: Id<"refundCases"> } = {}) {
  const events = await eventClosure(ctx, ids);
  for (const e of events) {
    if (e.refundCaseId && e.refundCaseId !== opts.keepRefundCase) {
      const rc = await ctx.db.get(e.refundCaseId);
      if (rc && rc.settledEventId === e._id) {
        await ctx.db.patch(rc._id, { status: "requested", settledEventId: undefined, resolvedAt: undefined, resolvedBy: undefined });
      }
    }
    if (e.importBatchId) {
      const rows = await ctx.db.query("importRows").withIndex("by_batch", (q) => q.eq("batchId", e.importBatchId!)).collect();
      for (const r of rows.filter((x) => x.eventId === e._id)) {
        await ctx.db.patch(r._id, { status: "matched", eventId: undefined, reviewedAt: undefined, reviewedBy: undefined, problem: "Its ledger event was deleted by the Owner — approve or reject again." });
      }
    }
  }
  for (const e of events) await ctx.db.delete(e._id);
  return events;
}

const eventSnapshot = (events: Doc<"financialEvents">[]) =>
  events.map((e) => ({ code: e.code, kind: e.kind, category: e.category, amountCents: e.amountCents, from: e.fromStage, to: e.toStage, effectiveAt: e.effectiveAt, sourceRef: e.sourceRef, reverses: Boolean(e.reversesId) }));

export const updateFinancialEvent = authedMutation({
  args: {
    eventId: v.id("financialEvents"),
    amountCents: v.number(),
    effectiveAt: v.number(),
    stage: v.optional(moneyStageValidator), // where the kind lets Finance choose
    category: v.optional(expenseCategoryValidator),
    connectsQty: v.optional(v.number()),
    clientId: v.optional(v.id("clients")),
    contractId: v.optional(v.id("contracts")),
    milestoneId: v.optional(v.id("milestones")),
    currency: v.optional(v.string()),
    sourceRef: v.optional(v.string()),
    evidence: v.optional(v.string()),
    notes: v.optional(v.string()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { eventId, reason, ...a }) => {
    requireOwner(ctx.viewer);
    const e = await ctx.db.get(eventId);
    if (!e) fail("Event not found.");
    if (!Number.isInteger(a.amountCents) || a.amountCents <= 0) fail("Enter an amount above $0.");
    if (!Number.isFinite(a.effectiveAt)) fail("Enter the transaction date.");
    if (e.kind === "expense" && !a.category) fail("Choose the expense category.");
    if (a.connectsQty !== undefined && (!Number.isInteger(a.connectsQty) || a.connectsQty <= 0)) fail("Connects quantity must be a whole number.");

    let patch: Partial<Doc<"financialEvents">>;
    if (e.reversesId) {
      // A reversal mirrors its original: only its date and notes are its own.
      patch = { effectiveAt: a.effectiveAt, notes: clean(a.notes) };
    } else {
      // Links: milestone → contract → client, all on the event's profile.
      let { clientId, contractId } = a;
      const milestone = a.milestoneId ? await ctx.db.get(a.milestoneId) : null;
      if (a.milestoneId && !milestone) fail("Milestone not found.");
      if (milestone) contractId = milestone.contractId;
      const contract = contractId ? await ctx.db.get(contractId) : null;
      if (contractId && !contract) fail("Contract not found.");
      if (contract) clientId = contract.clientId;
      const client = clientId ? await ctx.db.get(clientId) : null;
      if (clientId && !client) fail("Client not found.");
      if (client && client.profileId !== e.profileId) fail("That client belongs to a different Upwork profile.");
      // The form always sends the stage for kinds that have a choice (none = direct release / paid by card).
      const { from, to } = flowFor(e.kind, a.stage);
      patch = {
        amountCents: a.amountCents,
        effectiveAt: a.effectiveAt,
        fromStage: from,
        toStage: to,
        category: e.kind === "expense" ? a.category : undefined,
        connectsQty: e.kind === "expense" && a.category === "connects_purchase" ? a.connectsQty : undefined,
        clientId,
        contractId,
        milestoneId: milestone?._id,
        currency: (a.currency?.trim() || e.currency).toUpperCase(),
        sourceRef: clean(a.sourceRef),
        evidence: clean(a.evidence),
        notes: clean(a.notes),
      };
    }
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(patch)) {
      const old = (e as Record<string, unknown>)[k];
      if (JSON.stringify(old ?? null) !== JSON.stringify(val ?? null)) {
        before[k] = old;
        after[k] = val;
      }
    }
    if (!Object.keys(after).length) return null;
    await ctx.db.patch(e._id, patch);
    // A reversal follows its original's amount, stages and links.
    if (!e.reversesId) {
      for (const r of await ctx.db.query("financialEvents").withIndex("by_reverses", (q) => q.eq("reversesId", e._id)).collect()) {
        await ctx.db.patch(r._id, {
          amountCents: patch.amountCents,
          fromStage: patch.toStage,
          toStage: patch.fromStage,
          category: patch.category,
          connectsQty: patch.connectsQty,
          clientId: patch.clientId,
          contractId: patch.contractId,
          milestoneId: patch.milestoneId,
          currency: patch.currency,
        });
      }
    }
    await audit(ctx, ctx.viewer.user, {
      action: "finance.event_edited",
      entityType: "financialEvent",
      entityId: e._id,
      entityCode: e.code,
      clientId: patch.clientId ?? e.clientId,
      summary: `${e.code} edited: ${Object.keys(after).join(", ")}${"amountCents" in after ? ` (${money(e.amountCents)} → ${money(patch.amountCents!)})` : ""}`,
      before,
      after,
      reason: clean(reason),
      override: true,
    });
    return null;
  },
});

export const deleteFinancialEvent = authedMutation({
  args: { eventId: v.id("financialEvents"), reason: v.optional(v.string()) },
  handler: async (ctx, { eventId, reason }) => {
    requireOwner(ctx.viewer);
    const e = await ctx.db.get(eventId);
    if (!e) fail("Event not found.");
    const removed = await purgeEvents(ctx, [eventId]);
    const others = removed.filter((x) => x._id !== eventId).map((x) => x.code);
    await audit(ctx, ctx.viewer.user, {
      action: "finance.event_deleted",
      entityType: "financialEvent",
      entityId: e._id,
      entityCode: e.code,
      clientId: e.clientId,
      summary: `${e.code} deleted (${e.kind.replace("_", " ")} ${money(e.amountCents)})${others.length ? `, with linked ${others.join(", ")}` : ""}`,
      before: eventSnapshot(removed),
      reason: clean(reason),
      override: true,
    });
    return { deleted: removed.length };
  },
});

// ── Refund cases ────────────────────────────────────────────────────────────

export const updateRefundCase = authedMutation({
  args: {
    refundCaseId: v.id("refundCases"),
    requestedCents: v.number(),
    reason: v.string(),
    contractId: v.optional(v.id("contracts")),
    resolution: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireOwner(ctx.viewer);
    const rc = await ctx.db.get(args.refundCaseId);
    if (!rc) fail("Refund case not found.");
    if (!Number.isInteger(args.requestedCents) || args.requestedCents <= 0) fail("Enter the amount the client asked for.");
    if (!args.reason.trim()) fail("Give the reason for the refund request.");
    if (args.contractId) {
      const k = await ctx.db.get(args.contractId);
      if (!k || k.clientId !== rc.clientId) fail("That contract belongs to a different client.");
    }
    const patch = { requestedCents: args.requestedCents, reason: args.reason.trim(), contractId: args.contractId, resolution: clean(args.resolution) };
    await ctx.db.patch(rc._id, patch);
    await audit(ctx, ctx.viewer.user, {
      action: "refund.edited",
      entityType: "refundCase",
      entityId: rc._id,
      entityCode: rc.code,
      clientId: rc.clientId,
      summary: `${rc.code} edited`,
      before: { requestedCents: rc.requestedCents, reason: rc.reason, contractId: rc.contractId, resolution: rc.resolution },
      after: patch,
      override: true,
    });
    return null;
  },
});

/** Back to "requested". A settled case's refund event is deleted with it, so it can be settled again. */
export const reopenRefundCase = authedMutation({
  args: { refundCaseId: v.id("refundCases"), reason: v.optional(v.string()) },
  handler: async (ctx, { refundCaseId, reason }) => {
    requireOwner(ctx.viewer);
    const rc = await ctx.db.get(refundCaseId);
    if (!rc) fail("Refund case not found.");
    if (rc.status === "requested") return null;
    const removed = rc.settledEventId ? await purgeEvents(ctx, [rc.settledEventId]) : [];
    await ctx.db.patch(rc._id, { status: "requested", settledEventId: undefined, resolvedAt: undefined, resolvedBy: undefined, resolution: undefined });
    await audit(ctx, ctx.viewer.user, {
      action: "refund.reopened",
      entityType: "refundCase",
      entityId: rc._id,
      entityCode: rc.code,
      clientId: rc.clientId,
      summary: `${rc.code} reopened (was ${rc.status})${removed.length ? `; refund ${removed.map((e) => e.code).join(", ")} deleted` : ""}`,
      before: { status: rc.status, resolution: rc.resolution, events: eventSnapshot(removed) },
      reason: clean(reason),
      override: true,
    });
    return null;
  },
});

/** Deletes the case. A confirmed refund it settled stays in the ledger unless `withEvent`. */
export const deleteRefundCase = authedMutation({
  args: { refundCaseId: v.id("refundCases"), withEvent: v.optional(v.boolean()), reason: v.optional(v.string()) },
  handler: async (ctx, { refundCaseId, withEvent, reason }) => {
    requireOwner(ctx.viewer);
    const rc = await ctx.db.get(refundCaseId);
    if (!rc) fail("Refund case not found.");
    const linked = (await ctx.db.query("financialEvents").withIndex("by_client", (q) => q.eq("clientId", rc.clientId)).collect()).filter((e) => e.refundCaseId === rc._id);
    const removed = withEvent && linked.length ? await purgeEvents(ctx, linked.map((e) => e._id), { keepRefundCase: rc._id }) : [];
    for (const e of linked) if (!removed.some((r) => r._id === e._id)) await ctx.db.patch(e._id, { refundCaseId: undefined });
    await ctx.db.delete(rc._id);
    await audit(ctx, ctx.viewer.user, {
      action: "refund.deleted",
      entityType: "refundCase",
      entityId: rc._id,
      entityCode: rc.code,
      clientId: rc.clientId,
      summary: `${rc.code} deleted (${rc.status}, ${money(rc.requestedCents)} requested)${removed.length ? `; refund ${removed.map((e) => e.code).join(", ")} deleted` : ""}`,
      before: { ...rc, events: eventSnapshot(removed) },
      reason: clean(reason),
      override: true,
    });
    return null;
  },
});

// ── Bids & leads ────────────────────────────────────────────────────────────

export const deleteBid = authedMutation({
  args: { bidId: v.id("bids"), reason: v.optional(v.string()) },
  handler: async (ctx, { bidId, reason }) => {
    requireOwner(ctx.viewer);
    const bid = await ctx.db.get(bidId);
    if (!bid) fail("Bid not found.");
    // Its lead and client stay; they just lose the link back to the bid.
    const leads = await ctx.db.query("leads").withIndex("by_bid", (q) => q.eq("bidId", bidId)).collect();
    for (const l of leads) {
      await ctx.db.patch(l._id, { bidId: undefined, clientStats: l.clientStats ?? bid.clientStats });
      if (l.clientId) {
        const c = await ctx.db.get(l.clientId);
        if (c?.bidId === bidId) await ctx.db.patch(c._id, { bidId: undefined });
      }
    }
    await ctx.db.delete(bidId);
    const { _id, _creationTime, ...snapshot } = bid;
    await audit(ctx, ctx.viewer.user, {
      action: "bid.deleted",
      entityType: "bid",
      entityId: bidId,
      entityCode: bid.code,
      summary: `${bid.code} deleted${bid.jobTitle ? ` — ${bid.jobTitle}` : ""}${leads.length ? `; ${leads.map((l) => l.code).join(", ")} kept without the bid link` : ""}`,
      before: snapshot,
      reason: clean(reason),
      override: true,
    });
    return null;
  },
});

export const deleteLead = authedMutation({
  args: { leadId: v.id("leads"), reason: v.optional(v.string()) },
  handler: async (ctx, { leadId, reason }) => {
    requireOwner(ctx.viewer);
    const lead = await ctx.db.get(leadId);
    if (!lead) fail("Lead not found.");
    const client = await ctx.db.query("clients").withIndex("by_lead", (q) => q.eq("leadId", leadId)).first();
    if (client) fail(`This lead became client ${client.code}. Delete the client first, then the lead.`);
    const activities = await ctx.db.query("leadActivities").withIndex("by_lead", (q) => q.eq("leadId", leadId)).collect();
    const versions = await ctx.db.query("opportunityVersions").withIndex("by_lead", (q) => q.eq("leadId", leadId)).collect();
    for (const a of activities) await ctx.db.delete(a._id);
    for (const ver of versions) await ctx.db.delete(ver._id);
    if (lead.bidId) {
      const bid = await ctx.db.get(lead.bidId);
      if (bid?.leadId === leadId) await ctx.db.patch(bid._id, { leadId: undefined });
    }
    await ctx.db.delete(leadId);
    const { _id, _creationTime, ...snapshot } = lead;
    await audit(ctx, ctx.viewer.user, {
      action: "lead.deleted",
      entityType: "lead",
      entityId: leadId,
      entityCode: lead.code,
      summary: `${lead.code} (${lead.clientName}) deleted with ${activities.length} activit${activities.length === 1 ? "y" : "ies"}`,
      before: snapshot,
      reason: clean(reason),
      override: true,
    });
    return null;
  },
});

export const deleteLeadActivity = authedMutation({
  args: { activityId: v.id("leadActivities") },
  handler: async (ctx, { activityId }) => {
    requireOwner(ctx.viewer);
    const a = await ctx.db.get(activityId);
    if (!a) fail("Activity not found.");
    const lead = await ctx.db.get(a.leadId);
    await ctx.db.delete(activityId);
    await audit(ctx, ctx.viewer.user, {
      action: "lead.activity_deleted",
      entityType: "lead",
      entityId: a.leadId,
      entityCode: lead?.code,
      summary: `${lead?.code ?? "Lead"}: activity "${a.summary}" deleted`,
      before: { type: a.type, at: a.at, summary: a.summary, details: a.details },
      override: true,
    });
    return null;
  },
});

// ── Clients & contracts ─────────────────────────────────────────────────────

async function deleteProjectRows(ctx: MutationCtx, project: Doc<"projects">) {
  const deliverables = await ctx.db.query("deliverables").withIndex("by_project", (q) => q.eq("projectId", project._id)).collect();
  for (const d of deliverables) await ctx.db.delete(d._id);
  const milestones = await ctx.db.query("milestones").withIndex("by_contract", (q) => q.eq("contractId", project.contractId)).collect();
  for (const m of milestones) if (m.projectId === project._id) await ctx.db.patch(m._id, { projectId: undefined });
  await ctx.db.delete(project._id);
  return deliverables.length;
}

async function deleteMilestoneRows(ctx: MutationCtx, m: Doc<"milestones">) {
  for (const a of await ctx.db.query("milestoneActivity").withIndex("by_milestone", (q) => q.eq("milestoneId", m._id)).collect()) await ctx.db.delete(a._id);
  const projects = await ctx.db.query("projects").withIndex("by_contract", (q) => q.eq("contractId", m.contractId)).collect();
  for (const p of projects) {
    for (const d of await ctx.db.query("deliverables").withIndex("by_project", (q) => q.eq("projectId", p._id)).collect()) {
      if (d.milestoneId === m._id) await ctx.db.patch(d._id, { milestoneId: undefined });
    }
  }
  const events = await ctx.db.query("financialEvents").withIndex("by_milestone", (q) => q.eq("milestoneId", m._id)).collect();
  const removed = await purgeEvents(ctx, events.map((e) => e._id));
  await ctx.db.delete(m._id);
  return removed;
}

/** Clears links to a deleted client/contract/milestone from import rows still being reviewed. */
async function unlinkImportRows(ctx: MutationCtx, match: (r: Doc<"importRows">) => boolean) {
  for (const status of ["matched", "unmatched"] as const) {
    for (const r of await ctx.db.query("importRows").withIndex("by_status", (q) => q.eq("status", status)).collect()) {
      if (!match(r)) continue;
      const next = { ...r, clientId: undefined, contractId: undefined, milestoneId: undefined };
      await ctx.db.patch(r._id, { clientId: undefined, contractId: undefined, milestoneId: undefined, status: readyToApprove(next) ? "matched" : "unmatched", problem: readyToApprove(next) ? undefined : "Its match was deleted — choose again." });
    }
  }
}

async function deleteContractRows(ctx: MutationCtx, contract: Doc<"contracts">) {
  const count = { milestones: 0, weeks: 0, entries: 0, projects: 0, events: [] as Doc<"financialEvents">[] };
  for (const m of await ctx.db.query("milestones").withIndex("by_contract", (q) => q.eq("contractId", contract._id)).collect()) {
    count.events.push(...(await deleteMilestoneRows(ctx, m)));
    count.milestones++;
  }
  for (const w of await ctx.db.query("hourlyWeeks").withIndex("by_contract", (q) => q.eq("contractId", contract._id)).collect()) {
    await ctx.db.delete(w._id);
    count.weeks++;
  }
  for (const e of await ctx.db.query("timeEntries").withIndex("by_contract_week", (q) => q.eq("contractId", contract._id)).collect()) {
    await ctx.db.delete(e._id);
    count.entries++;
  }
  for (const r of await ratesOf(ctx, contract._id)) await ctx.db.delete(r._id);
  for (const p of await ctx.db.query("projects").withIndex("by_contract", (q) => q.eq("contractId", contract._id)).collect()) {
    await deleteProjectRows(ctx, p);
    count.projects++;
  }
  const events = await ctx.db.query("financialEvents").withIndex("by_contract", (q) => q.eq("contractId", contract._id)).collect();
  count.events.push(...(await purgeEvents(ctx, events.map((e) => e._id))));
  for (const rc of await ctx.db.query("refundCases").withIndex("by_client", (q) => q.eq("clientId", contract.clientId)).collect()) {
    if (rc.contractId === contract._id) await ctx.db.patch(rc._id, { contractId: undefined });
  }
  await unlinkImportRows(ctx, (r) => r.contractId === contract._id);
  await ctx.db.delete(contract._id);
  return count;
}

export const deleteContract = authedMutation({
  args: { contractId: v.id("contracts"), reason: v.optional(v.string()) },
  handler: async (ctx, { contractId, reason }) => {
    requireOwner(ctx.viewer);
    const contract = await ctx.db.get(contractId);
    if (!contract) fail("Contract not found.");
    const n = await deleteContractRows(ctx, contract);
    const { _id, _creationTime, ...snapshot } = contract;
    await audit(ctx, ctx.viewer.user, {
      action: "contract.deleted",
      entityType: "contract",
      entityId: contractId,
      entityCode: contract.code,
      clientId: contract.clientId,
      summary: `${contract.code} "${contract.title}" deleted with ${n.milestones} milestone(s), ${n.weeks} hourly week(s), ${n.projects} project(s) and ${n.events.length} ledger event(s)`,
      before: { ...snapshot, events: eventSnapshot(n.events) },
      reason: clean(reason),
      override: true,
    });
    return null;
  },
});

export const deleteClient = authedMutation({
  args: { clientId: v.id("clients"), reason: v.optional(v.string()) },
  handler: async (ctx, { clientId, reason }) => {
    requireOwner(ctx.viewer);
    const client = await ctx.db.get(clientId);
    if (!client) fail("Client not found.");
    let contracts = 0;
    const events: Doc<"financialEvents">[] = [];
    for (const k of await ctx.db.query("contracts").withIndex("by_client", (q) => q.eq("clientId", clientId)).collect()) {
      events.push(...(await deleteContractRows(ctx, k)).events);
      contracts++;
    }
    for (const p of await ctx.db.query("projects").withIndex("by_client", (q) => q.eq("clientId", clientId)).collect()) await deleteProjectRows(ctx, p);
    // Client-level money (refunds, opening entries) not tied to a contract.
    const rest = await ctx.db.query("financialEvents").withIndex("by_client", (q) => q.eq("clientId", clientId)).collect();
    events.push(...(await purgeEvents(ctx, rest.map((e) => e._id))));
    const cases = await ctx.db.query("refundCases").withIndex("by_client", (q) => q.eq("clientId", clientId)).collect();
    for (const rc of cases) await ctx.db.delete(rc._id);
    await unlinkImportRows(ctx, (r) => r.clientId === clientId);
    // The lead goes back to Won, ready to convert again.
    const lead = await ctx.db.get(client.leadId);
    if (lead && lead.clientId === clientId) {
      await ctx.db.patch(lead._id, { clientId: undefined, outcome: lead.outcome === "converted" ? "won" : lead.outcome });
    }
    await ctx.db.delete(clientId);
    const { _id, _creationTime, ...snapshot } = client;
    await audit(ctx, ctx.viewer.user, {
      action: "client.deleted",
      entityType: "client",
      entityId: clientId,
      entityCode: client.code,
      summary: `${client.code} (${client.name}) deleted with ${contracts} contract(s), ${cases.length} refund case(s) and ${events.length} ledger event(s)${lead ? `; ${lead.code} set back to Won` : ""}`,
      before: { ...snapshot, events: eventSnapshot(events) },
      reason: clean(reason),
      override: true,
    });
    return null;
  },
});

/** Undo a closure: the contract is open again and milestones the closure cancelled come back. */
export const reopenContract = authedMutation({
  args: { contractId: v.id("contracts"), reason: v.optional(v.string()) },
  handler: async (ctx, { contractId, reason }) => {
    requireOwner(ctx.viewer);
    const contract = await ctx.db.get(contractId);
    if (!contract) fail("Contract not found.");
    if (contract.status !== "ended") fail("This contract isn't closed.");
    await ctx.db.patch(contractId, { status: "active", endedAt: undefined, endKind: undefined, endReason: undefined, closure: undefined, pausedAt: undefined });
    let restored = 0;
    const closedAt = contract.closure?.recordedAt;
    for (const m of await ctx.db.query("milestones").withIndex("by_contract", (q) => q.eq("contractId", contractId)).collect()) {
      if (m.cancelledAt && closedAt && m.cancelledAt === closedAt) {
        await ctx.db.patch(m._id, { cancelledAt: undefined, cancelReason: undefined, forecastUpdatedAt: Date.now() });
        restored++;
      }
    }
    const client = await ctx.db.get(contract.clientId);
    if (client && (client.status === "inactive" || client.status === "ended")) {
      await ctx.db.patch(client._id, { status: contract.engagement === "actual_contract" ? "active" : "trial" });
    }
    await audit(ctx, ctx.viewer.user, {
      action: "contract.reopened",
      entityType: "contract",
      entityId: contractId,
      entityCode: contract.code,
      clientId: contract.clientId,
      summary: `${contract.code} reopened (was ${contract.endKind ?? "ended"})${restored ? `; ${restored} milestone(s) the closure cancelled restored` : ""}`,
      before: { status: contract.status, endedAt: contract.endedAt, endKind: contract.endKind, endReason: contract.endReason, closure: contract.closure },
      after: { status: "active" },
      reason: clean(reason),
      override: true,
    });
    return null;
  },
});

// ── Billing plan ────────────────────────────────────────────────────────────

export const deleteMilestone = authedMutation({
  args: { milestoneId: v.id("milestones"), reason: v.optional(v.string()) },
  handler: async (ctx, { milestoneId, reason }) => {
    requireOwner(ctx.viewer);
    const m = await ctx.db.get(milestoneId);
    if (!m) fail("Milestone not found.");
    const contract = await ctx.db.get(m.contractId);
    await unlinkImportRows(ctx, (r) => r.milestoneId === milestoneId);
    const removed = await deleteMilestoneRows(ctx, m);
    const { _id, _creationTime, ...snapshot } = m;
    await audit(ctx, ctx.viewer.user, {
      action: "milestone.deleted",
      entityType: "milestone",
      entityId: milestoneId,
      entityCode: m.code,
      clientId: contract?.clientId,
      summary: `${m.code} "${m.title}" (${money(m.amountCents)}) deleted${removed.length ? ` with ${removed.length} ledger event(s)` : ""}`,
      before: { ...snapshot, events: eventSnapshot(removed) },
      reason: clean(reason),
      override: true,
    });
    return null;
  },
});

export const restoreMilestone = authedMutation({
  args: { milestoneId: v.id("milestones") },
  handler: async (ctx, { milestoneId }) => {
    requireOwner(ctx.viewer);
    const m = await ctx.db.get(milestoneId);
    if (!m) fail("Milestone not found.");
    if (!m.cancelledAt) return null;
    const contract = await ctx.db.get(m.contractId);
    await ctx.db.patch(milestoneId, { cancelledAt: undefined, cancelReason: undefined, forecastUpdatedAt: Date.now() });
    await audit(ctx, ctx.viewer.user, {
      action: "milestone.restored",
      entityType: "milestone",
      entityId: milestoneId,
      entityCode: m.code,
      clientId: contract?.clientId,
      summary: `${m.code} restored (was cancelled)`,
      before: { cancelledAt: m.cancelledAt, cancelReason: m.cancelReason },
      override: true,
    });
    return null;
  },
});

/** Removes one delivery-log entry and replays the rest to rebuild the milestone's dates. */
export const deleteMilestoneActivity = authedMutation({
  args: { activityId: v.id("milestoneActivity") },
  handler: async (ctx, { activityId }) => {
    requireOwner(ctx.viewer);
    const a = await ctx.db.get(activityId);
    if (!a) fail("Activity not found.");
    const m = await ctx.db.get(a.milestoneId);
    await ctx.db.delete(activityId);
    if (m) {
      const rest = (await ctx.db.query("milestoneActivity").withIndex("by_milestone", (q) => q.eq("milestoneId", m._id)).collect()).sort((x, y) => x.at - y.at || x._creationTime - y._creationTime);
      let submittedAt: number | undefined;
      let approvedAt: number | undefined;
      let workCompletedAt: number | undefined;
      for (const h of rest) {
        if (h.kind === "submitted" || h.kind === "resubmitted") submittedAt = h.at;
        if (h.kind === "revision_requested") (submittedAt = undefined), (approvedAt = undefined);
        if (h.kind === "approved") approvedAt = h.at;
        if (h.kind === "work_completed") workCompletedAt = h.at;
      }
      const readiness = submittedAt ? "delivered" : m.readiness === "delivered" ? (workCompletedAt ? "ready_to_submit" : "in_production") : m.readiness;
      await ctx.db.patch(m._id, { submittedAt, approvedAt, workCompletedAt, readiness, forecastUpdatedAt: Date.now() });
    }
    const contract = m ? await ctx.db.get(m.contractId) : null;
    await audit(ctx, ctx.viewer.user, {
      action: "milestone.activity_deleted",
      entityType: "milestone",
      entityId: a.milestoneId,
      entityCode: m?.code,
      clientId: contract?.clientId,
      summary: `${m?.code ?? "Milestone"}: "${a.kind.replace("_", " ")}" entry of ${new Date(a.at).toISOString().slice(0, 10)} deleted`,
      before: { kind: a.kind, at: a.at, note: a.note },
      override: true,
    });
    return null;
  },
});

/** Re-price unbilled weeks from a Monday at the terms now in force. */
async function repriceFrom(ctx: MutationCtx, contract: Doc<"contracts">, from: number) {
  const rates = await ratesOf(ctx, contract._id);
  const ledger = await ctx.db.query("financialEvents").withIndex("by_contract", (q) => q.eq("contractId", contract._id)).collect();
  const weeks = await ctx.db.query("hourlyWeeks").withIndex("by_contract", (q) => q.eq("contractId", contract._id).gte("weekStart", from)).collect();
  for (const w of weeks) {
    if (weekState(w, ledger, Date.now(), DEFAULT_TIMING).billed) continue;
    const terms = termsAt(contract, rates, w.weekStart);
    const { billableMinutes, amountCents } = weekAmount(w.minutes, terms.rateCents, terms.limitMinutes);
    await ctx.db.patch(w._id, { rateCents: terms.rateCents, limitMinutes: terms.limitMinutes, billableMinutes, amountCents });
  }
}

export const deleteRateChange = authedMutation({
  args: { rateId: v.id("contractRates") },
  handler: async (ctx, { rateId }) => {
    requireOwner(ctx.viewer);
    const r = await ctx.db.get(rateId);
    if (!r) fail("Rate change not found.");
    const contract = await ctx.db.get(r.contractId);
    await ctx.db.delete(rateId);
    if (contract) await repriceFrom(ctx, contract, mondayOf(r.effectiveFrom));
    await audit(ctx, ctx.viewer.user, {
      action: "contract.rate_deleted",
      entityType: "contract",
      entityId: r.contractId,
      entityCode: contract?.code,
      clientId: contract?.clientId,
      summary: `${contract?.code}: rate change of ${money(r.rateCents)}/h from ${new Date(r.effectiveFrom).toISOString().slice(0, 10)} deleted; unbilled weeks re-priced`,
      before: { rateCents: r.rateCents, weeklyLimitMinutes: r.weeklyLimitMinutes, effectiveFrom: r.effectiveFrom, reason: r.reason },
      override: true,
    });
    return null;
  },
});

/** Removes a week's hours. Ledger money for it stays, linked to the contract only. */
export const deleteHourlyWeek = authedMutation({
  args: { weekId: v.id("hourlyWeeks"), reason: v.optional(v.string()) },
  handler: async (ctx, { weekId, reason }) => {
    requireOwner(ctx.viewer);
    const w = await ctx.db.get(weekId);
    if (!w) fail("Week not found.");
    const contract = await ctx.db.get(w.contractId);
    const entries = await ctx.db.query("timeEntries").withIndex("by_contract_week", (q) => q.eq("contractId", w.contractId).eq("weekStart", w.weekStart)).collect();
    for (const e of entries) await ctx.db.delete(e._id);
    for (const e of await ctx.db.query("financialEvents").withIndex("by_contract", (q) => q.eq("contractId", w.contractId)).collect()) {
      if (e.hourlyWeekId === weekId) await ctx.db.patch(e._id, { hourlyWeekId: undefined });
    }
    await ctx.db.delete(weekId);
    await audit(ctx, ctx.viewer.user, {
      action: "hourly_week.deleted",
      entityType: "contract",
      entityId: w.contractId,
      entityCode: contract?.code,
      clientId: contract?.clientId,
      summary: `${contract?.code}: week of ${new Date(w.weekStart).toISOString().slice(0, 10)} deleted (${(w.minutes / 60).toFixed(2)} h, ${entries.length} entr${entries.length === 1 ? "y" : "ies"})`,
      before: { weekStart: w.weekStart, minutes: w.minutes, amountCents: w.amountCents, rateCents: w.rateCents },
      reason: clean(reason),
      override: true,
    });
    return null;
  },
});

// ── Delivery ────────────────────────────────────────────────────────────────

export const deleteProject = authedMutation({
  args: { projectId: v.id("projects"), reason: v.optional(v.string()) },
  handler: async (ctx, { projectId, reason }) => {
    requireOwner(ctx.viewer);
    const p = await ctx.db.get(projectId);
    if (!p) fail("Project not found.");
    const deliverables = await deleteProjectRows(ctx, p);
    const { _id, _creationTime, ...snapshot } = p;
    await audit(ctx, ctx.viewer.user, {
      action: "project.deleted",
      entityType: "project",
      entityId: projectId,
      entityCode: p.code,
      clientId: p.clientId,
      summary: `${p.code} "${p.title}" deleted with ${deliverables} deliverable(s)`,
      before: snapshot,
      reason: clean(reason),
      override: true,
    });
    return null;
  },
});

export const deleteDeliverable = authedMutation({
  args: { deliverableId: v.id("deliverables") },
  handler: async (ctx, { deliverableId }) => {
    requireOwner(ctx.viewer);
    const d = await ctx.db.get(deliverableId);
    if (!d) fail("Deliverable not found.");
    const p = await ctx.db.get(d.projectId);
    await ctx.db.delete(deliverableId);
    await audit(ctx, ctx.viewer.user, {
      action: "deliverable.deleted",
      entityType: "project",
      entityId: d.projectId,
      entityCode: p?.code,
      clientId: p?.clientId,
      summary: `${p?.code ?? "Project"}: deliverable "${d.title}" deleted`,
      before: { title: d.title, stage: d.stage, editorId: d.editorId, dueAt: d.dueAt },
      override: true,
    });
    return null;
  },
});

// ── Finance imports ─────────────────────────────────────────────────────────

/** A rejected row goes back to review. (Approved rows reopen when their event is deleted.) */
export const reopenImportRow = authedMutation({
  args: { rowId: v.id("importRows") },
  handler: async (ctx, { rowId }) => {
    requireOwner(ctx.viewer);
    const row = await ctx.db.get(rowId);
    if (!row) fail("Row not found.");
    if (row.status !== "rejected") fail(row.status === "approved" ? "Delete the row's ledger event to reopen it." : `This row is ${row.status}.`);
    const ready = readyToApprove(row) || ((row.kind === "funded" || row.kind === "submitted") && Boolean(row.milestoneId));
    await ctx.db.patch(rowId, { status: ready ? "matched" : "unmatched", rejectReason: undefined, reviewedAt: undefined, reviewedBy: undefined });
    const b = await ctx.db.get(row.batchId);
    await audit(ctx, ctx.viewer.user, {
      action: "finance.import_row_reopened",
      entityType: "importBatch",
      entityId: row.batchId,
      entityCode: b?.code,
      summary: `${b?.code} line ${row.line} reopened (was rejected: ${row.rejectReason ?? "no reason"})`,
      override: true,
    });
    return null;
  },
});

/** Deletes an import and its staged rows. Events already approved from it stay in the ledger. */
export const deleteImportBatch = authedMutation({
  args: { batchId: v.id("importBatches") },
  handler: async (ctx, { batchId }) => {
    requireOwner(ctx.viewer);
    const b = await ctx.db.get(batchId);
    if (!b) fail("Import not found.");
    const rows = await ctx.db.query("importRows").withIndex("by_batch", (q) => q.eq("batchId", batchId)).collect();
    for (const r of rows) {
      const ev = r.eventId ? await ctx.db.get(r.eventId) : null;
      if (ev) await ctx.db.patch(ev._id, { importBatchId: undefined, evidence: `Upwork CSV ${b.fileName} line ${r.line}` });
      await ctx.db.delete(r._id);
    }
    await ctx.db.delete(batchId);
    await audit(ctx, ctx.viewer.user, {
      action: "finance.import_deleted",
      entityType: "importBatch",
      entityId: batchId,
      entityCode: b.code,
      summary: `${b.code} (${b.fileName}) deleted with ${rows.length} staged row(s); approved events kept`,
      before: { fileName: b.fileName, rowCount: b.rowCount, importedAt: b.importedAt },
      override: true,
    });
    return null;
  },
});

// ── Targets, profiles ───────────────────────────────────────────────────────

export const deleteTarget = authedMutation({
  args: { targetId: v.id("targets") },
  handler: async (ctx, { targetId }) => {
    requireOwner(ctx.viewer);
    const t = await ctx.db.get(targetId);
    if (!t) fail("Target not found.");
    await ctx.db.delete(targetId);
    // If this target had superseded another, the earlier one runs on again.
    const siblings = t.userId
      ? await ctx.db.query("targets").withIndex("by_user", (q) => q.eq("userId", t.userId).eq("metric", t.metric)).collect()
      : await ctx.db.query("targets").withIndex("by_profile", (q) => q.eq("profileId", t.profileId).eq("metric", t.metric)).collect();
    const prev = siblings.filter((s) => s.effectiveFrom < t.effectiveFrom).sort((a, b) => b.effectiveFrom - a.effectiveFrom)[0];
    if (prev && prev.effectiveTo !== undefined && prev.effectiveTo < t.effectiveFrom) await ctx.db.patch(prev._id, { effectiveTo: t.effectiveTo });
    const who = t.userId ? (await ctx.db.get(t.userId))?.name : t.profileId ? (await ctx.db.get(t.profileId))?.name : undefined;
    await audit(ctx, ctx.viewer.user, {
      action: "target.deleted",
      entityType: "target",
      entityId: targetId,
      summary: `Target for ${who ?? "—"} deleted: ${t.metric} ${t.period} = ${t.value} from ${new Date(t.effectiveFrom).toISOString().slice(0, 10)}`,
      before: { metric: t.metric, period: t.period, value: t.value, effectiveFrom: t.effectiveFrom, effectiveTo: t.effectiveTo },
      override: true,
    });
    return null;
  },
});

export const deleteAssignment = authedMutation({
  args: { assignmentId: v.id("profileAssignments") },
  handler: async (ctx, { assignmentId }) => {
    requireOwner(ctx.viewer);
    const a = await ctx.db.get(assignmentId);
    if (!a) fail("Assignment not found.");
    const profile = await ctx.db.get(a.profileId);
    const user = await ctx.db.get(a.userId);
    await ctx.db.delete(assignmentId);
    await audit(ctx, ctx.viewer.user, {
      action: "profile.assignment_deleted",
      entityType: "upworkProfile",
      entityId: a.profileId,
      entityCode: profile?.code,
      summary: `${profile?.name ?? "Profile"}: ${a.kind} assignment of ${user?.name ?? "—"} (from ${new Date(a.startAt).toISOString().slice(0, 10)}) deleted`,
      before: { kind: a.kind, userId: a.userId, startAt: a.startAt, endAt: a.endAt },
      override: true,
    });
    return null;
  },
});

/** A profile can go only once nothing references it; otherwise set it inactive. */
export const deleteProfile = authedMutation({
  args: { profileId: v.id("upworkProfiles") },
  handler: async (ctx, { profileId }) => {
    requireOwner(ctx.viewer);
    const p = await ctx.db.get(profileId);
    if (!p) fail("Profile not found.");
    const used = [
      ["bid", await ctx.db.query("bids").withIndex("by_profile", (q) => q.eq("profileId", profileId)).first()],
      ["lead", await ctx.db.query("leads").withIndex("by_profile", (q) => q.eq("profileId", profileId)).first()],
      ["client", await ctx.db.query("clients").withIndex("by_profile", (q) => q.eq("profileId", profileId)).first()],
      ["ledger event", await ctx.db.query("financialEvents").withIndex("by_profile", (q) => q.eq("profileId", profileId)).first()],
    ].filter(([, doc]) => doc).map(([label]) => label as string);
    if (used.length) fail(`${p.name} still has ${used.join(", ")} records. Delete those first, or set the profile inactive.`);
    for (const a of await ctx.db.query("profileAssignments").withIndex("by_profile", (q) => q.eq("profileId", profileId)).collect()) await ctx.db.delete(a._id);
    for (const t of await ctx.db.query("targets").withIndex("by_profile", (q) => q.eq("profileId", profileId)).collect()) await ctx.db.delete(t._id);
    await ctx.db.delete(profileId);
    await audit(ctx, ctx.viewer.user, {
      action: "profile.deleted",
      entityType: "upworkProfile",
      entityId: profileId,
      entityCode: p.code,
      summary: `Profile ${p.name} deleted`,
      before: { name: p.name, reportingLabel: p.reportingLabel, niche: p.niche, region: p.region, status: p.status },
      override: true,
    });
    return null;
  },
});

// ── What a delete takes with it (for the confirm dialog) ────────────────────

export const deleteImpact = authedQuery({
  args: {
    kind: v.union(v.literal("client"), v.literal("contract"), v.literal("milestone"), v.literal("lead"), v.literal("financialEvent"), v.literal("project")),
    id: v.string(),
  },
  handler: async (ctx, { kind, id }) => {
    if (!ctx.viewer.isOwner) return null;
    const lines: string[] = [];
    const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
    const eventsOf = async (ids: Id<"financialEvents">[]) => (await eventClosure(ctx, ids)).length;
    if (kind === "financialEvent") {
      const n = await eventsOf([id as Id<"financialEvents">]);
      if (n > 1) lines.push(`${plural(n - 1, "linked ledger event")} (reversal, clearing or fee)`);
    }
    if (kind === "milestone") {
      const ev = await ctx.db.query("financialEvents").withIndex("by_milestone", (q) => q.eq("milestoneId", id as Id<"milestones">)).collect();
      const n = await eventsOf(ev.map((e) => e._id));
      if (n) lines.push(plural(n, "ledger event"));
    }
    if (kind === "contract" || kind === "client") {
      const contracts =
        kind === "contract"
          ? [await ctx.db.get(id as Id<"contracts">)].filter((x): x is Doc<"contracts"> => Boolean(x))
          : await ctx.db.query("contracts").withIndex("by_client", (q) => q.eq("clientId", id as Id<"clients">)).collect();
      let milestones = 0;
      let weeks = 0;
      let projects = 0;
      const eventIds: Id<"financialEvents">[] = [];
      for (const k of contracts) {
        milestones += (await ctx.db.query("milestones").withIndex("by_contract", (q) => q.eq("contractId", k._id)).collect()).length;
        weeks += (await ctx.db.query("hourlyWeeks").withIndex("by_contract", (q) => q.eq("contractId", k._id)).collect()).length;
        projects += (await ctx.db.query("projects").withIndex("by_contract", (q) => q.eq("contractId", k._id)).collect()).length;
        eventIds.push(...(await ctx.db.query("financialEvents").withIndex("by_contract", (q) => q.eq("contractId", k._id)).collect()).map((e) => e._id));
      }
      if (kind === "client") {
        lines.push(plural(contracts.length, "contract"));
        eventIds.push(...(await ctx.db.query("financialEvents").withIndex("by_client", (q) => q.eq("clientId", id as Id<"clients">)).collect()).map((e) => e._id));
        const cases = await ctx.db.query("refundCases").withIndex("by_client", (q) => q.eq("clientId", id as Id<"clients">)).collect();
        if (cases.length) lines.push(plural(cases.length, "refund case"));
      }
      if (milestones) lines.push(plural(milestones, "milestone"));
      if (weeks) lines.push(plural(weeks, "hourly week"));
      if (projects) lines.push(`${plural(projects, "project")} and their deliverables`);
      const n = await eventsOf([...new Set(eventIds)]);
      if (n) lines.push(plural(n, "ledger event"));
    }
    if (kind === "lead") {
      const lead = await ctx.db.get(id as Id<"leads">);
      const client = lead ? await ctx.db.query("clients").withIndex("by_lead", (q) => q.eq("leadId", lead._id)).first() : null;
      if (client) return { lines: [], blocked: `This lead became client ${client.code}. Delete the client first.` };
      const acts = lead ? (await ctx.db.query("leadActivities").withIndex("by_lead", (q) => q.eq("leadId", lead._id)).collect()).length : 0;
      if (acts) lines.push(plural(acts, "activity", "activities"));
    }
    if (kind === "project") {
      const n = (await ctx.db.query("deliverables").withIndex("by_project", (q) => q.eq("projectId", id as Id<"projects">)).collect()).length;
      if (n) lines.push(plural(n, "deliverable"));
    }
    return { lines, blocked: undefined as string | undefined };
  },
});

/** One ledger event as stored, for the Owner's edit form. */
export const financialEvent = authedQuery({
  args: { eventId: v.id("financialEvents") },
  handler: async (ctx, { eventId }) => {
    requireOwner(ctx.viewer);
    const e = await ctx.db.get(eventId);
    if (!e) fail("Event not found.");
    const reversal = await ctx.db.query("financialEvents").withIndex("by_reverses", (q) => q.eq("reversesId", eventId)).first();
    const original = e.reversesId ? await ctx.db.get(e.reversesId) : null;
    return { ...e, reversedByCode: reversal?.code, reversesCode: original?.code };
  },
});
