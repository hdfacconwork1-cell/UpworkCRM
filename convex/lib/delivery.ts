import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { fail, profileScope, type Viewer } from "./core";
import { AGENCY_WIDE_ROLES } from "./permissions";

import { milestoneMoney, projectedClearAt } from "./ledger";
import { loadTiming } from "./settings";
import {
  DAY_MS,
  DEFAULT_TIMING,
  FIXED_REVIEW_DAYS,
  HOURLY_AVAILABLE_AFTER_DAYS,
  SECURITY_HOLD_DAYS,
  STALE_FORECAST_DAYS,
  type Timing,
} from "./timing";

export { DAY_MS, DEFAULT_TIMING, FIXED_REVIEW_DAYS, HOURLY_AVAILABLE_AFTER_DAYS, SECURITY_HOLD_DAYS, STALE_FORECAST_DAYS, loadTiming };
export type { Timing };

export function utcDay(ms: number) {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

export function mondayOf(ms: number) {
  const day = utcDay(ms);
  const dow = (new Date(day).getUTCDay() + 6) % 7; // Monday = 0
  return day - dow * DAY_MS;
}

export type Reliability = "secure" | "estimated" | "at_risk" | "cancelled";

// PM readiness × target date → expected availability and how much to trust it.
export function milestoneForecast(m: Doc<"milestones">, now = Date.now(), t: Timing = DEFAULT_TIMING) {
  if (m.cancelledAt) {
    return { expectedAvailableAt: undefined, reliability: "cancelled" as Reliability, reason: "Cancelled", stale: false };
  }
  const stale = now - m.forecastUpdatedAt > t.staleDays * DAY_MS;
  // Actual delivery events beat the PM's estimate.
  if (m.approvedAt) {
    return { expectedAvailableAt: m.approvedAt + t.holdDays * DAY_MS, reliability: "secure" as Reliability, reason: "Client approved — release to be confirmed", stale: false };
  }
  if (m.submittedAt) {
    return { expectedAvailableAt: m.submittedAt + (t.reviewDays + t.holdDays) * DAY_MS, reliability: "secure" as Reliability, reason: "Submitted for payment", stale: false };
  }
  if (!m.pmTargetSubmitAt) {
    return { expectedAvailableAt: undefined, reliability: "at_risk" as Reliability, reason: "No PM submission date", stale };
  }
  const expectedAvailableAt = m.pmTargetSubmitAt + (t.reviewDays + t.holdDays) * DAY_MS;
  if (m.readiness === "awaiting_assets" || m.readiness === "not_started") {
    return {
      expectedAvailableAt,
      reliability: "at_risk" as Reliability,
      reason: m.readiness === "awaiting_assets" ? "Waiting for client assets" : "Work not started",
      stale,
    };
  }
  if (m.readiness !== "delivered" && m.pmTargetSubmitAt < utcDay(now)) {
    return { expectedAvailableAt, reliability: "at_risk" as Reliability, reason: "PM submission date has passed", stale };
  }
  if (m.readiness === "delivered") {
    return { expectedAvailableAt, reliability: "secure" as Reliability, reason: "Work delivered", stale };
  }
  return { expectedAvailableAt, reliability: "estimated" as Reliability, reason: "In production with a PM date", stale };
}

export function hourlyAvailableAt(weekStart: number, t: Timing = DEFAULT_TIMING) {
  return weekStart + t.hourlyDays * DAY_MS;
}

export function monthBounds(now = Date.now()) {
  const d = new Date(now);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - 1;
  return { start, end };
}

// ── Access ─────────────────────────────────────────────────────────────────

export function isAgencyWide(viewer: Viewer) {
  return viewer.user.roles.some((r) => AGENCY_WIDE_ROLES.includes(r));
}

/** Owner, BUH, PM and Production Lead may plan and edit projects. */
export function canManageProjects(viewer: Viewer) {
  return ["owner", "buh", "pm", "production_lead"].some((r) => viewer.hasRole(r as never));
}

export async function canSeeClient(ctx: QueryCtx, viewer: Viewer, client: Doc<"clients">) {
  if (!viewer.can("clients.read")) return false;
  if (client.pmId === viewer.user._id) return true;
  const scope = await profileScope(ctx, viewer.user);
  return scope === "all" || scope.has(client.profileId);
}

export async function loadClient(ctx: QueryCtx, viewer: Viewer, clientId: Id<"clients">) {
  const client = await ctx.db.get(clientId);
  if (!client) fail("Client not found.");
  if (!(await canSeeClient(ctx, viewer, client))) fail("You don't have access to this client.");
  return client;
}

export async function loadContract(ctx: QueryCtx, viewer: Viewer, contractId: Id<"contracts">) {
  const contract = await ctx.db.get(contractId);
  if (!contract) fail("Contract not found.");
  const client = await loadClient(ctx, viewer, contract.clientId);
  return { contract, client };
}

export async function canSeeProject(ctx: QueryCtx, viewer: Viewer, project: Doc<"projects">) {
  if (!viewer.can("projects.read")) return false;
  const me = viewer.user._id;
  if (isAgencyWide(viewer)) return true;
  if (project.pmId === me || project.productionLeadId === me || project.leadEditorId === me) return true;
  if (viewer.hasRole("pm") || viewer.hasRole("bidder")) {
    const scope = await profileScope(ctx, viewer.user);
    if (scope === "all" || scope.has(project.profileId)) return true;
  }
  // Editors see projects where they edit at least one deliverable.
  const mine = await ctx.db
    .query("deliverables")
    .withIndex("by_editor", (q) => q.eq("editorId", me))
    .collect();
  return mine.some((d) => d.projectId === project._id);
}

export async function loadProject(ctx: QueryCtx, viewer: Viewer, projectId: Id<"projects">) {
  const project = await ctx.db.get(projectId);
  if (!project) fail("Project not found.");
  if (!(await canSeeProject(ctx, viewer, project))) fail("You don't have access to this project.");
  return project;
}

/** Owner, BUH and PM plan the billing side (milestones, hourly weeks). */
export function canPlanBilling(viewer: Viewer) {
  return viewer.hasRole("owner") || viewer.hasRole("buh") || viewer.hasRole("pm");
}

// ── Forecast per contract ──────────────────────────────────────────────────
// "Expected this month" counts only secure/estimated plan items that become
// available this month; at-risk items are reported separately. When nothing
// is planned yet, the contract's manual estimate is used and labelled so.

export type ContractForecast = {
  expectedThisMonthCents: number;
  atRiskCents: number;
  plannedTotalCents: number;
  source: "plan" | "manual" | "none" | "ended";
  overPlanned: boolean;
  staleCount: number;
};

export function contractForecast(
  contract: Doc<"contracts">,
  milestones: Doc<"milestones">[],
  weeks: Doc<"hourlyWeeks">[],
  now = Date.now(),
  ledger: Doc<"financialEvents">[] = [],
  t: Timing = DEFAULT_TIMING,
): ContractForecast {
  const { start, end } = monthBounds(now);
  const live = milestones.filter((m) => !m.cancelledAt);
  const plannedTotalCents =
    contract.billing === "fixed"
      ? live.reduce((s, m) => s + m.amountCents, 0)
      : weeks.reduce((s, w) => s + w.amountCents, 0);
  const overPlanned =
    contract.billing === "fixed" &&
    contract.agreedValueCents !== undefined &&
    plannedTotalCents > contract.agreedValueCents;
  // Ended: unperformed milestones were cancelled at closure; what remains
  // (delivered milestones, logged weeks, pending releases) is still receivable.
  const ended = contract.status === "ended";
  // Paused: work not yet submitted can't be counted on until it resumes.
  const paused = contract.status === "paused";
  let expected = 0;
  let atRisk = 0;
  let staleCount = 0;
  const today = utcDay(now);
  if (contract.billing === "fixed") {
    for (const m of live) {
      // Platform-confirmed releases override the PM forecast (SRS §4.3).
      const money = milestoneMoney(ledger.filter((e) => e.milestoneId === m._id));
      if (money.releasedCents > 0 && money.lastReleaseAt) {
        const clearAt = projectedClearAt(money.lastReleaseAt, t);
        if (clearAt >= today && clearAt >= start && clearAt <= end) expected += money.releasedCents;
      }
      const remaining = m.amountCents - money.releasedCents;
      if (remaining <= 0) continue;
      const f = milestoneForecast(m, now, t);
      if (f.stale && !ended) staleCount++;
      if (f.reliability === "at_risk" || (paused && !m.submittedAt && !m.approvedAt)) {
        // Undated or slipping work is risk regardless of month.
        if (!f.expectedAvailableAt || f.expectedAvailableAt <= end) atRisk += remaining;
        continue;
      }
      if (f.expectedAvailableAt && f.expectedAvailableAt >= start && f.expectedAvailableAt <= end) {
        expected += remaining;
      }
    }
  } else {
    const billedWeeks = new Set(ledger.filter((e) => e.hourlyWeekId && !e.reversesId).map((e) => e.hourlyWeekId));
    for (const w of weeks) {
      if (billedWeeks.has(w._id)) continue; // confirmed on Upwork; the ledger carries it now
      const at = hourlyAvailableAt(w.weekStart, t);
      if (at >= start && at <= end) expected += w.amountCents;
    }
  }
  const hasPlan = contract.billing === "fixed" ? live.length > 0 : weeks.length > 0;
  if (ended) return { expectedThisMonthCents: expected, atRiskCents: atRisk, plannedTotalCents, source: "ended", overPlanned, staleCount };
  if (!hasPlan) {
    const manual = contract.expectedThisMonthCents ?? 0;
    return {
      expectedThisMonthCents: manual,
      atRiskCents: 0,
      plannedTotalCents,
      source: manual ? "manual" : "none",
      overPlanned,
      staleCount,
    };
  }
  return { expectedThisMonthCents: expected, atRiskCents: atRisk, plannedTotalCents, source: "plan", overPlanned, staleCount };
}

export async function contractPlan(ctx: QueryCtx, contract: Doc<"contracts">) {
  const milestones = await ctx.db
    .query("milestones")
    .withIndex("by_contract", (q) => q.eq("contractId", contract._id))
    .collect();
  const weeks = await ctx.db
    .query("hourlyWeeks")
    .withIndex("by_contract", (q) => q.eq("contractId", contract._id))
    .collect();
  const ledger = await ctx.db
    .query("financialEvents")
    .withIndex("by_contract", (q) => q.eq("contractId", contract._id))
    .collect();
  const timing = await loadTiming(ctx);
  return { milestones, weeks, ledger, timing, forecast: contractForecast(contract, milestones, weeks, Date.now(), ledger, timing) };
}

export async function userNames(ctx: QueryCtx, ids: (Id<"users"> | undefined)[]) {
  const unique = [...new Set(ids.filter((x): x is Id<"users"> => Boolean(x)))];
  const docs = await Promise.all(unique.map((id) => ctx.db.get(id)));
  const map = new Map<Id<"users">, string>();
  docs.forEach((d) => d && map.set(d._id, d.name));
  return (id: Id<"users"> | undefined) => (id ? map.get(id) : undefined);
}

// ── Project helpers (shared by projects.ts and pm.ts) ──────────────────────

export function requireManager(viewer: Viewer) {
  viewer.require("projects.write");
  if (!canManageProjects(viewer)) fail("Only the Owner, BUH, a PM or the Production Lead can change projects.");
}

// Stage timestamps that travel with a stage change (history stays in the audit trail).
export function stageFields(project: Doc<"projects">, stage: Doc<"projects">["stage"], now = Date.now()) {
  if (project.stage === stage) return { stage };
  return {
    stage,
    completedAt: stage === "completed" ? now : undefined,
    waitingSince: stage === "waiting_assets" ? now : undefined,
  };
}

// Why a project needs attention. Empty = on track.
export function riskReasons(p: Doc<"projects">, staleDays = STALE_FORECAST_DAYS, now = Date.now()) {
  const reasons: string[] = [];
  if (p.stage === "completed") return reasons;
  if (p.blocker) reasons.push(p.blocker);
  if (p.stage === "waiting_assets") reasons.push("Waiting on client");
  if (p.stage === "on_hold") reasons.push("On hold");
  if (p.dueAt && p.dueAt < utcDay(now)) reasons.push("Past due date");
  if (now - p.forecastUpdatedAt > staleDays * DAY_MS) reasons.push(`Forecast not updated in ${staleDays} days`);
  return reasons;
}

export async function assertAssignable(ctx: QueryCtx, id: Id<"users"> | undefined, roles: Doc<"users">["roles"], label: string) {
  if (!id) return;
  const u = await ctx.db.get(id);
  if (!u || u.status !== "active" || !u.roles.some((r) => roles.includes(r))) fail(`Choose an active ${label}.`);
}
