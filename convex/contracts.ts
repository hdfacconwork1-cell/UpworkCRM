import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { audit, fail, type Viewer } from "./lib/core";
import { assertWeekEditable, contractMoney, milestoneState, profilePaidOut, ratesOf, rollupWeek, termsAt, weekAmount, weekRow, weekState } from "./lib/contracts";
import { canPlanBilling, contractPlan, DAY_MS, loadContract, milestoneForecast, mondayOf, userNames, utcDay } from "./lib/delivery";
import { authedMutation, authedQuery } from "./lib/functions";
import { DEFAULT_TIMING } from "./lib/timing";

// Contract Details (PAGE-CONTRACT-DETAIL-01) and contract lifecycle.
// This CRM records what happened on Upwork; changing a status here doesn't
// change the contract on Upwork.

function requirePlanner(viewer: Viewer) {
  if (!canPlanBilling(viewer)) fail("Only the Owner, BUH or a PM can update billing plans and timesheets.");
}

const hours = (m: number) => `${(m / 60).toFixed(2)} h`;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// ── Read ────────────────────────────────────────────────────────────────────

export const detail = authedQuery({
  args: { contractId: v.id("contracts") },
  handler: async (ctx, { contractId }) => {
    ctx.viewer.require("clients.read");
    const { contract, client } = await loadContract(ctx, ctx.viewer, contractId);
    const now = Date.now();
    const plan = await contractPlan(ctx, contract);
    const { ledger, timing } = plan;
    const paid = await profilePaidOut(ctx, client.profileId);
    const rates = (await ratesOf(ctx, contractId)).sort((a, b) => b.effectiveFrom - a.effectiveFrom);
    const projects = await ctx.db.query("projects").withIndex("by_contract", (q) => q.eq("contractId", contractId)).collect();
    const refundCases = (await ctx.db.query("refundCases").withIndex("by_client", (q) => q.eq("clientId", client._id)).collect()).filter(
      (r) => r.contractId === contractId,
    );

    const milestoneActivity = new Map<Id<"milestones">, Doc<"milestoneActivity">[]>();
    for (const m of plan.milestones) {
      milestoneActivity.set(m._id, await ctx.db.query("milestoneActivity").withIndex("by_milestone", (q) => q.eq("milestoneId", m._id)).collect());
    }
    const entries =
      contract.billing === "hourly"
        ? await ctx.db.query("timeEntries").withIndex("by_contract_week", (q) => q.eq("contractId", contractId)).collect()
        : [];

    const name = await userNames(ctx, [
      contract.ownerId ?? client.pmId,
      contract.createdBy,
      contract.closure?.recordedBy,
      client.pmId,
      client.sellerId,
      ...rates.map((r) => r.setBy),
      ...ledger.map((e) => e.createdBy),
      ...[...milestoneActivity.values()].flat().map((a) => a.by),
      ...entries.map((e) => e.loggedBy),
      ...projects.map((p) => p.pmId),
    ]);

    const milestones = plan.milestones
      .sort((a, b) => a.position - b.position)
      .map((m) => ({
        ...m,
        ...milestoneForecast(m, now, timing),
        money: milestoneState(m, ledger, paid),
        activity: (milestoneActivity.get(m._id) ?? []).sort((a, b) => b.at - a.at).map((a) => ({ ...a, byName: name(a.by) })),
        revisions: (milestoneActivity.get(m._id) ?? []).filter((a) => a.kind === "revision_requested").length,
      }));

    const weeks = plan.weeks
      .sort((a, b) => b.weekStart - a.weekStart)
      .map((w) => ({
        ...w,
        billableMinutes: w.billableMinutes ?? w.minutes,
        state: weekState(w, ledger, now, timing, paid),
        entries: entries
          .filter((e) => e.weekStart === w.weekStart)
          .sort((a, b) => a.workDate - b.workDate)
          .map((e) => ({ ...e, loggedByName: name(e.loggedBy) })),
      }));

    const seesLedger = ctx.viewer.can("finance.read");
    const reversedBy = new Map(ledger.filter((e) => e.reversesId).map((e) => [e.reversesId!, e.code]));
    const codeOf = new Map(ledger.map((e) => [e._id, e.code]));
    const milestoneCode = new Map(plan.milestones.map((m) => [m._id, m.code]));
    const weekLabel = new Map(plan.weeks.map((w) => [w._id, iso(w.weekStart)]));

    // Activity chronology: everything audited about this contract and its billing items.
    const ids = new Set<string>([contractId, ...plan.milestones.map((m) => m._id), ...ledger.map((e) => e._id)]);
    const history = (await ctx.db.query("auditEvents").withIndex("by_client", (q) => q.eq("clientId", client._id)).order("desc").take(400))
      .filter((e) => ids.has(e.entityId))
      .slice(0, 150)
      .filter((e) => seesLedger || e.entityType !== "financialEvent");

    // Latest expected payment: next dated item still to arrive.
    const upcoming: { at: number; amountCents: number; label: string; actual: boolean }[] = [];
    for (const m of milestones) {
      if (m.cancelledAt || m.money.remainingCents + m.money.pendingCents <= 0) continue;
      if (m.money.pendingCents > 0 && m.money.lastReleaseAt) upcoming.push({ at: m.money.lastReleaseAt + timing.holdDays * DAY_MS, amountCents: m.money.pendingCents, label: m.title, actual: true });
      if (m.money.remainingCents > 0 && m.expectedAvailableAt && m.reliability !== "at_risk") upcoming.push({ at: m.expectedAvailableAt, amountCents: m.money.remainingCents, label: m.title, actual: false });
    }
    for (const w of weeks) {
      if (w.state.status === "available" || w.state.status === "paid") continue;
      upcoming.push({ at: w.state.expectedAvailableAt, amountCents: w.state.releasedCents > 0 ? w.state.releasedCents - w.state.clearedCents : w.amountCents, label: `Week of ${iso(w.weekStart)}`, actual: w.state.expectedIsActual });
    }
    upcoming.sort((a, b) => a.at - b.at);
    const today = utcDay(now);
    const lead = await ctx.db.get(client.leadId);

    return {
      opportunityOpen: lead?.opportunity?.status === "open",
      contract: {
        ...contract,
        ownerName: name(contract.ownerId ?? client.pmId),
        createdByName: name(contract.createdBy),
        closureByName: name(contract.closure?.recordedBy),
      },
      client: { _id: client._id, code: client.code, name: client.name, status: client.status, pmName: name(client.pmId), sellerName: name(client.sellerId), profileId: client.profileId },
      terms: contract.billing === "hourly" ? termsAt(contract, rates, mondayOf(now)) : undefined,
      rates: rates.map((r) => ({ ...r, setByName: name(r.setBy) })),
      money: contractMoney(ledger, paid),
      forecast: plan.forecast,
      nextPayment: upcoming.find((u) => u.at >= today) ?? upcoming[upcoming.length - 1],
      milestones,
      weeks,
      projects: projects.map((p) => ({ _id: p._id, code: p.code, title: p.title, stage: p.stage, dueAt: p.dueAt, pmName: name(p.pmId) })),
      refundCases: refundCases.sort((a, b) => b.requestedAt - a.requestedAt),
      ledger: seesLedger
        ? ledger
            .sort((a, b) => b.effectiveAt - a.effectiveAt || b.postedAt - a.postedAt)
            .map((e) => ({
              _id: e._id,
              code: e.code,
              kind: e.kind,
              category: e.category,
              fromStage: e.fromStage,
              toStage: e.toStage,
              amountCents: e.amountCents,
              currency: e.currency,
              effectiveAt: e.effectiveAt,
              postedAt: e.postedAt,
              sourceRef: e.sourceRef,
              notes: e.notes,
              item: e.milestoneId ? milestoneCode.get(e.milestoneId) : e.hourlyWeekId ? `Week ${weekLabel.get(e.hourlyWeekId)}` : undefined,
              createdByName: name(e.createdBy),
              reversedByCode: reversedBy.get(e._id),
              reversesCode: e.reversesId ? codeOf.get(e.reversesId) : undefined,
            }))
        : [],
      history,
      can: {
        write: ctx.viewer.can("clients.write"),
        plan: canPlanBilling(ctx.viewer),
        finance: ctx.viewer.can("finance.write"),
        seesLedger,
      },
    };
  },
});

// ── Lifecycle ───────────────────────────────────────────────────────────────

export const pause = authedMutation({
  args: { contractId: v.id("contracts"), reason: v.string() },
  handler: async (ctx, { contractId, reason }) => {
    ctx.viewer.require("clients.write");
    const { contract, client } = await loadContract(ctx, ctx.viewer, contractId);
    if (contract.status === "ended") fail("This contract has ended.");
    if (contract.status === "paused") fail("This contract is already paused.");
    if (!reason.trim()) fail("Say why the contract is paused.");
    await ctx.db.patch(contractId, { status: "paused", pausedAt: Date.now() });
    await audit(ctx, ctx.viewer.user, {
      action: "contract.paused",
      entityType: "contract",
      entityId: contractId,
      entityCode: contract.code,
      clientId: client._id,
      summary: `${contract.code} paused — unsubmitted work moves to at risk`,
      before: { status: contract.status },
      after: { status: "paused" },
      reason: reason.trim(),
    });
    return null;
  },
});

export const resume = authedMutation({
  args: { contractId: v.id("contracts"), note: v.optional(v.string()) },
  handler: async (ctx, { contractId, note }) => {
    ctx.viewer.require("clients.write");
    const { contract, client } = await loadContract(ctx, ctx.viewer, contractId);
    if (contract.status !== "paused") fail("Only a paused contract can be resumed.");
    await ctx.db.patch(contractId, { status: "active", pausedAt: undefined });
    await audit(ctx, ctx.viewer.user, {
      action: "contract.resumed",
      entityType: "contract",
      entityId: contractId,
      entityCode: contract.code,
      clientId: client._id,
      summary: `${contract.code} resumed`,
      before: { status: "paused", pausedAt: contract.pausedAt },
      after: { status: "active" },
      reason: note?.trim() || undefined,
    });
    return null;
  },
});

// New hourly terms from a Monday. Unbilled weeks from that date are re-priced;
// billed weeks keep the rate they were billed at.
export const changeRate = authedMutation({
  args: {
    contractId: v.id("contracts"),
    rateCents: v.number(),
    weeklyLimitMinutes: v.optional(v.number()),
    effectiveFrom: v.number(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("clients.write");
    const { contract, client } = await loadContract(ctx, ctx.viewer, args.contractId);
    if (contract.billing !== "hourly") fail("Only hourly contracts have an hourly rate.");
    const endedOverride = contract.status === "ended";
    if (endedOverride && !ctx.viewer.isOwner) fail("This contract has ended.");
    if (!Number.isInteger(args.rateCents) || args.rateCents <= 0) fail("Enter the new hourly rate.");
    if (args.weeklyLimitMinutes !== undefined && (!Number.isInteger(args.weeklyLimitMinutes) || args.weeklyLimitMinutes <= 0 || args.weeklyLimitMinutes > 168 * 60)) {
      fail("The weekly limit must be between 1 and 168 hours.");
    }
    if (!args.reason.trim()) fail("Say why the rate is changing.");
    const effectiveFrom = mondayOf(args.effectiveFrom);
    if (effectiveFrom < mondayOf(contract.startAt)) fail("The change can't start before the contract did.");
    const rates = await ratesOf(ctx, contract._id);
    if (rates.some((r) => r.effectiveFrom === effectiveFrom)) fail("A rate change already starts that week.");
    const before = termsAt(contract, rates, effectiveFrom);
    await ctx.db.insert("contractRates", {
      contractId: contract._id,
      rateCents: args.rateCents,
      weeklyLimitMinutes: args.weeklyLimitMinutes,
      effectiveFrom,
      reason: args.reason.trim(),
      setBy: ctx.viewer.user._id,
    });
    // Re-price unbilled weeks on or after the change (until a later change takes over).
    const weeks = await ctx.db.query("hourlyWeeks").withIndex("by_contract", (q) => q.eq("contractId", contract._id).gte("weekStart", effectiveFrom)).collect();
    const ledger = await ctx.db.query("financialEvents").withIndex("by_contract", (q) => q.eq("contractId", contract._id)).collect();
    const after = [...rates, { effectiveFrom, rateCents: args.rateCents, weeklyLimitMinutes: args.weeklyLimitMinutes } as Doc<"contractRates">];
    let repriced = 0;
    let frozen = 0;
    for (const w of weeks) {
      if (weekState(w, ledger, Date.now(), DEFAULT_TIMING).billed) {
        frozen++;
        continue;
      }
      const terms = termsAt(contract, after, w.weekStart);
      const { billableMinutes, amountCents } = weekAmount(w.minutes, terms.rateCents, terms.limitMinutes);
      await ctx.db.patch(w._id, { rateCents: terms.rateCents, limitMinutes: terms.limitMinutes, billableMinutes, amountCents });
      repriced++;
    }
    // The contract's own hourlyRateCents stays the original base rate: weeks
    // before the first change still price from it. Current terms come from termsAt.
    await audit(ctx, ctx.viewer.user, {
      action: "contract.rate_changed",
      entityType: "contract",
      entityId: contract._id,
      entityCode: contract.code,
      clientId: client._id,
      summary: `${contract.code}: $${(args.rateCents / 100).toFixed(2)}/h${args.weeklyLimitMinutes ? `, limit ${hours(args.weeklyLimitMinutes)}` : ""} from ${iso(effectiveFrom)}; ${repriced} unbilled week(s) re-priced, ${frozen} billed week(s) kept`,
      before,
      after: { rateCents: args.rateCents, limitMinutes: args.weeklyLimitMinutes, effectiveFrom },
      reason: args.reason.trim(),
      override: endedOverride,
    });
    return { repriced, frozen };
  },
});

// ── Weekly timesheet (hourly) ───────────────────────────────────────────────

/** Returns true when the Owner logged past a lock (closed or paused contract). */
function checkWorkDate(contract: Doc<"contracts">, workDate: number, isOwner: boolean) {
  if (contract.billing !== "hourly") fail("Fixed-price contracts use milestones, not timesheets.");
  if (workDate > utcDay(Date.now())) fail("You can't log hours for a future date.");
  if (workDate < utcDay(contract.startAt)) fail("That date is before the contract started.");
  let override = false;
  const lock = (locked: boolean, message: string) => {
    if (!locked) return;
    if (!isOwner) fail(message);
    override = true;
  };
  lock(contract.status === "ended" && contract.endedAt !== undefined && workDate > contract.endedAt, "That date is after the contract was closed.");
  lock(contract.status === "paused" && contract.pausedAt !== undefined && workDate >= utcDay(contract.pausedAt), "The contract is paused from that date. Resume it to log new hours.");
  return override;
}

export const saveEntry = authedMutation({
  args: {
    contractId: v.id("contracts"),
    entryId: v.optional(v.id("timeEntries")),
    workDate: v.number(),
    minutes: v.number(),
    description: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requirePlanner(ctx.viewer);
    const { contract, client } = await loadContract(ctx, ctx.viewer, args.contractId);
    const workDate = utcDay(args.workDate);
    const owner = ctx.viewer.isOwner;
    let override = checkWorkDate(contract, workDate, owner);
    if (!Number.isInteger(args.minutes) || args.minutes <= 0 || args.minutes > 24 * 60) fail("Enter between 0.01 and 24 hours.");
    const description = args.description?.trim() || undefined;
    if (description && description.length > 300) fail("Keep the work description under 300 characters.");
    const weekStart = mondayOf(workDate);
    if (await assertWeekEditable(ctx, contract._id, weekStart, owner)) override = true;

    const existing = args.entryId ? await ctx.db.get(args.entryId) : null;
    if (args.entryId && (!existing || existing.contractId !== contract._id)) fail("Timesheet entry not found.");
    if (existing && existing.weekStart !== weekStart && (await assertWeekEditable(ctx, contract._id, existing.weekStart, owner))) override = true;

    const sameDay = (await ctx.db.query("timeEntries").withIndex("by_contract_week", (q) => q.eq("contractId", contract._id).eq("weekStart", weekStart).eq("workDate", workDate)).collect()).filter(
      (e) => e._id !== existing?._id,
    );
    if (sameDay.reduce((s, e) => s + e.minutes, 0) + args.minutes > 24 * 60) fail("That would be more than 24 hours on one day.");

    // A week logged as a single total before daily timesheets becomes one entry first.
    const legacy = await weekRow(ctx, contract._id, weekStart);
    const anyEntry = await ctx.db.query("timeEntries").withIndex("by_contract_week", (q) => q.eq("contractId", contract._id).eq("weekStart", weekStart)).first();
    if (legacy && legacy.minutes > 0 && !anyEntry) {
      await ctx.db.insert("timeEntries", { contractId: contract._id, weekStart, workDate: weekStart, minutes: legacy.minutes, description: legacy.notes ?? "Week total (logged before daily timesheets)", loggedBy: legacy.loggedBy });
    }

    if (existing) await ctx.db.patch(existing._id, { weekStart, workDate, minutes: args.minutes, description, loggedBy: ctx.viewer.user._id });
    else await ctx.db.insert("timeEntries", { contractId: contract._id, weekStart, workDate, minutes: args.minutes, description, loggedBy: ctx.viewer.user._id });
    await rollupWeek(ctx, contract, weekStart, ctx.viewer.user._id);
    if (existing && existing.weekStart !== weekStart) await rollupWeek(ctx, contract, existing.weekStart, ctx.viewer.user._id);
    if (contract.status === "initial_planning") await ctx.db.patch(contract._id, { status: "active" });

    await audit(ctx, ctx.viewer.user, {
      action: existing ? "timesheet.corrected" : "timesheet.logged",
      entityType: "contract",
      entityId: contract._id,
      entityCode: contract.code,
      clientId: client._id,
      summary: `${contract.code}: ${iso(workDate)} — ${hours(args.minutes)}${description ? ` · ${description}` : ""}`,
      before: existing ? { workDate: iso(existing.workDate), minutes: existing.minutes, description: existing.description } : undefined,
      after: { workDate: iso(workDate), minutes: args.minutes, description },
      override,
    });
    return null;
  },
});

export const removeEntry = authedMutation({
  args: { entryId: v.id("timeEntries"), reason: v.optional(v.string()) },
  handler: async (ctx, { entryId, reason }) => {
    requirePlanner(ctx.viewer);
    const entry = await ctx.db.get(entryId);
    if (!entry) fail("Timesheet entry not found.");
    const { contract, client } = await loadContract(ctx, ctx.viewer, entry.contractId);
    const override = await assertWeekEditable(ctx, contract._id, entry.weekStart, ctx.viewer.isOwner);
    // Unbilled draft hours only; the audit trail keeps what was removed.
    await ctx.db.delete(entryId);
    await rollupWeek(ctx, contract, entry.weekStart, ctx.viewer.user._id);
    await audit(ctx, ctx.viewer.user, {
      action: "timesheet.removed",
      entityType: "contract",
      entityId: contract._id,
      entityCode: contract.code,
      clientId: client._id,
      summary: `${contract.code}: removed ${hours(entry.minutes)} on ${iso(entry.workDate)}`,
      before: { workDate: iso(entry.workDate), minutes: entry.minutes, description: entry.description },
      reason: reason?.trim() || undefined,
      override,
    });
    return null;
  },
});

// ── Milestone delivery log (fixed price) ─────────────────────────────────────
// Work submission, revisions and approval. None of these move money: funding,
// release and availability come only from verified ledger events.

export const logMilestone = authedMutation({
  args: {
    milestoneId: v.id("milestones"),
    kind: v.union(v.literal("submitted"), v.literal("revision_requested"), v.literal("approved"), v.literal("work_completed")),
    at: v.number(),
    note: v.optional(v.string()),
    newTargetAt: v.optional(v.number()), // revisions: when it will be resubmitted
  },
  handler: async (ctx, args) => {
    requirePlanner(ctx.viewer);
    const m = await ctx.db.get(args.milestoneId);
    if (!m) fail("Milestone not found.");
    const { contract, client } = await loadContract(ctx, ctx.viewer, m.contractId);
    // Sequence locks below hold for everyone but the Owner (logged as an override).
    let override = false;
    const lock = (locked: boolean, message: string) => {
      if (!locked) return;
      if (!ctx.viewer.isOwner) fail(message);
      override = true;
    };
    lock(Boolean(m.cancelledAt), "This milestone was cancelled.");
    const at = utcDay(args.at);
    if (at > utcDay(Date.now())) fail("The date can't be in the future.");
    if (at < utcDay(contract.startAt)) fail("The date is before the contract started.");
    const history = await ctx.db.query("milestoneActivity").withIndex("by_milestone", (q) => q.eq("milestoneId", m._id)).collect();
    const now = Date.now();
    let kind: Doc<"milestoneActivity">["kind"] = args.kind;
    let patch: Partial<Doc<"milestones">> = {};
    switch (args.kind) {
      case "submitted":
        lock(Boolean(m.submittedAt && !m.approvedAt), "This milestone is already submitted and waiting for the client.");
        lock(Boolean(m.approvedAt), "The client already approved this milestone.");
        if (history.some((h) => h.kind === "revision_requested")) kind = "resubmitted";
        patch = { submittedAt: at, readiness: "delivered" };
        break;
      case "revision_requested":
        lock(!m.submittedAt, "Log a revision after the work was submitted.");
        lock(Boolean(m.approvedAt), "The client already approved this milestone.");
        patch = { approvedAt: undefined, submittedAt: undefined, readiness: "in_production", pmTargetSubmitAt: args.newTargetAt ?? m.pmTargetSubmitAt };
        break;
      case "approved":
        lock(!m.submittedAt, "Record the submission before the approval.");
        lock(Boolean(m.approvedAt), "The approval is already recorded.");
        patch = { approvedAt: at };
        break;
      case "work_completed":
        lock(Boolean(m.workCompletedAt), "Work is already marked completed.");
        patch = { workCompletedAt: at, readiness: m.readiness === "delivered" ? "delivered" : "ready_to_submit" };
        break;
    }
    await ctx.db.patch(m._id, { ...patch, forecastUpdatedAt: now });
    const note = args.note?.trim() || undefined;
    await ctx.db.insert("milestoneActivity", { milestoneId: m._id, contractId: contract._id, kind, at, note, by: ctx.viewer.user._id });
    const words = { submitted: "work submitted for payment", resubmitted: "work resubmitted", revision_requested: "client requested a revision", approved: "client approved (release still to be confirmed)", work_completed: "work marked completed" };
    await audit(ctx, ctx.viewer.user, {
      action: `milestone.${kind}`,
      entityType: "milestone",
      entityId: m._id,
      entityCode: m.code,
      clientId: client._id,
      summary: `${m.code}: ${words[kind]} on ${iso(at)}`,
      before: Object.fromEntries(Object.keys(patch).map((k) => [k, m[k as keyof typeof m]])),
      after: patch,
      reason: note,
      override,
    });
    return { kind };
  },
});
