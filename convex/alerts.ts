import type { Doc } from "./_generated/dataModel";
import { profileScope } from "./lib/core";
import { canManageProjects, canSeeProject, contractPlan, DAY_MS, loadTiming, milestoneForecast, utcDay } from "./lib/delivery";
import { authedQuery } from "./lib/functions";
import { projectedClearAt } from "./lib/ledger";

// In-app alerts (SRS §7.3), computed live from current records so they never
// duplicate and clear themselves once the underlying item is handled.

type Alert = {
  id: string;
  severity: "critical" | "warning" | "info";
  area: "Sales" | "Delivery" | "Finance" | "Admin";
  title: string;
  detail?: string;
  href: string;
};

const OPEN_LEAD = new Set(["active", "awaiting_reply", "on_hold"]);

export const mine = authedQuery({
  args: {},
  handler: async (ctx) => {
    const v = ctx.viewer;
    const me = v.user._id;
    const now = Date.now();
    const today = utcDay(now);
    const alerts: Alert[] = [];
    const timing = await loadTiming(ctx);

    // Bidder queue: own leads.
    if (v.can("leads.write")) {
      const leads = (await ctx.db.query("leads").withIndex("by_owner", (q) => q.eq("ownerId", me)).collect()).filter((l) => OPEN_LEAD.has(l.outcome));
      const overdue = leads.filter((l) => l.nextFollowUpAt !== undefined && l.nextFollowUpAt < today);
      const dueToday = leads.filter((l) => l.nextFollowUpAt !== undefined && l.nextFollowUpAt >= today && l.nextFollowUpAt < today + DAY_MS);
      const calls = leads.filter((l) => l.callStatus === "scheduled");
      const unplanned = leads.filter((l) => l.nextFollowUpAt === undefined);
      if (overdue.length) alerts.push({ id: "sales-overdue", severity: "critical", area: "Sales", title: `${overdue.length} follow-up(s) overdue`, detail: overdue.slice(0, 3).map((l) => l.clientName).join(", "), href: "/workspace" });
      if (dueToday.length) alerts.push({ id: "sales-today", severity: "warning", area: "Sales", title: `${dueToday.length} follow-up(s) due today`, href: "/workspace" });
      if (calls.length) alerts.push({ id: "sales-calls", severity: "info", area: "Sales", title: `${calls.length} call(s) / interview(s) scheduled`, href: "/workspace" });
      if (unplanned.length) alerts.push({ id: "sales-unplanned", severity: "info", area: "Sales", title: `${unplanned.length} open lead(s) without a next follow-up`, href: "/leads" });
      const won = (await ctx.db.query("leads").withIndex("by_owner", (q) => q.eq("ownerId", me)).collect()).filter((l) => l.outcome === "won" && !l.clientId);
      if (won.length) alerts.push({ id: "sales-convert", severity: "warning", area: "Sales", title: `${won.length} won lead(s) not converted to a client`, href: "/workspace" });
    }

    // PM / production: overdue, missing footage, stale forecasts, revisions, blocked billing.
    if (v.can("projects.read")) {
      const manager = canManageProjects(v);
      const projects = (await ctx.db.query("projects").collect()).filter((p) => p.stage !== "completed");
      const mineP: Doc<"projects">[] = [];
      for (const p of projects) {
        const involved = p.pmId === me || p.productionLeadId === me || p.leadEditorId === me;
        if ((manager && (involved || v.hasRole("owner") || v.hasRole("buh"))) || (!manager && (await canSeeProject(ctx, v, p)))) mineP.push(p);
      }
      if (manager) {
        const overdue = mineP.filter((p) => p.dueAt !== undefined && p.dueAt < today);
        const waiting = mineP.filter((p) => p.stage === "waiting_assets");
        const stale = mineP.filter((p) => now - p.forecastUpdatedAt > timing.staleDays * DAY_MS);
        const beyond = mineP.filter((p) => p.revisionsIncluded !== undefined && p.revisionRound > p.revisionsIncluded);
        const blocked = mineP.filter((p) => p.blocker);
        if (overdue.length) alerts.push({ id: "pm-overdue", severity: "critical", area: "Delivery", title: `${overdue.length} project(s) past due`, detail: overdue.slice(0, 3).map((p) => p.title).join(", "), href: "/projects" });
        if (waiting.length) alerts.push({ id: "pm-assets", severity: "warning", area: "Delivery", title: `${waiting.length} project(s) waiting for client footage`, href: "/projects" });
        if (blocked.length) alerts.push({ id: "pm-blocked", severity: "warning", area: "Delivery", title: `${blocked.length} project(s) blocked`, detail: blocked.slice(0, 2).map((p) => p.blocker).join(" · "), href: "/projects" });
        if (stale.length) alerts.push({ id: "pm-stale", severity: "info", area: "Delivery", title: `${stale.length} project forecast(s) not updated in ${timing.staleDays} days`, href: "/projects" });
        if (beyond.length) alerts.push({ id: "pm-revisions", severity: "info", area: "Delivery", title: `${beyond.length} project(s) beyond included revisions`, href: "/projects" });
        // Billing that can't move: at-risk milestones on contracts this PM looks after.
        if (canManageProjects(v) && v.can("clients.read")) {
          let risky = 0;
          const contractIds = [...new Set(mineP.map((p) => p.contractId))];
          for (const id of contractIds) {
            const k = await ctx.db.get(id);
            if (!k || k.status === "ended" || k.billing !== "fixed") continue;
            const plan = await contractPlan(ctx, k);
            risky += plan.milestones.filter((m) => !m.cancelledAt && m.readiness !== "delivered" && milestoneForecast(m, now, timing).reliability === "at_risk").length;
          }
          if (risky) alerts.push({ id: "pm-billing", severity: "warning", area: "Delivery", title: `${risky} milestone(s) at risk — payment can't move`, href: "/clients" });
        }
      }
      // Editors: own overdue deliverables.
      const mineD = (await ctx.db.query("deliverables").withIndex("by_editor", (q) => q.eq("editorId", me)).collect()).filter((d) => d.stage !== "completed" && d.stage !== "cancelled");
      const lateD = mineD.filter((d) => d.dueAt !== undefined && d.dueAt < today);
      if (lateD.length) alerts.push({ id: "ed-overdue", severity: "critical", area: "Delivery", title: `${lateD.length} of your deliverable(s) overdue`, href: "/projects" });
      const dueD = mineD.filter((d) => d.dueAt !== undefined && d.dueAt >= today && d.dueAt < today + DAY_MS);
      if (dueD.length) alerts.push({ id: "ed-today", severity: "warning", area: "Delivery", title: `${dueD.length} deliverable(s) due today`, href: "/projects" });
    }

    // Finance: unreconciled rows, refunds, expired cash forecasts, missing evidence.
    if (v.can("finance.write")) {
      const scope = await profileScope(ctx, v.user);
      const ok = (id: Doc<"upworkProfiles">["_id"]) => scope === "all" || scope.has(id);
      const unreconciled = (
        await Promise.all((["matched", "unmatched"] as const).map((status) => ctx.db.query("importRows").withIndex("by_status", (q) => q.eq("status", status)).collect()))
      )
        .flat()
        .filter((r) => ok(r.profileId));
      if (unreconciled.length) alerts.push({ id: "fin-unreconciled", severity: "warning", area: "Finance", title: `${unreconciled.length} unreconciled CSV row(s)`, href: "/finance/transactions" });
      const refunds = (await ctx.db.query("refundCases").withIndex("by_status", (q) => q.eq("status", "requested")).collect()).filter((r) => ok(r.profileId));
      if (refunds.length) alerts.push({ id: "fin-refunds", severity: "critical", area: "Finance", title: `${refunds.length} refund request(s) open`, href: "/finance/transactions" });
      const events = (await ctx.db.query("financialEvents").withIndex("by_effective", (q) => q.gte("effectiveAt", now - 120 * DAY_MS)).collect()).filter((e) => ok(e.profileId));
      const expired = events.filter((e) => {
        if (e.kind !== "released" || e.reversesId || events.some((r) => r.reversesId === e._id)) return false;
        if (projectedClearAt(e.effectiveAt, timing) >= today) return false;
        const used = events.filter((x) => x.relatedEventId === e._id).reduce((s, x) => s + (x.fromStage === "pending" ? x.amountCents : x.toStage === "pending" ? -x.amountCents : 0), 0);
        return e.amountCents - used > 0;
      });
      if (expired.length) alerts.push({ id: "fin-clear", severity: "warning", area: "Finance", title: `${expired.length} release(s) past their hold date — confirm they're available`, href: "/finance/transactions" });
      const noEvidence = events.filter((e) => !e.reversesId && !e.sourceRef && !e.evidence && e.kind !== "opening_balance" && !e.relatedEventId);
      if (noEvidence.length) alerts.push({ id: "fin-evidence", severity: "info", area: "Finance", title: `${noEvidence.length} event(s) without an Upwork reference or evidence`, href: "/finance/transactions" });
    }

    // Admin: locked sign-ins, users without a PIN, expiring temporary access.
    if (v.can("team.manage")) {
      const users = await ctx.db.query("users").withIndex("by_status", (q) => q.eq("status", "active")).collect();
      const locked = users.filter((u) => u.lockedUntil && u.lockedUntil > now);
      const failing = users.filter((u) => !locked.includes(u) && u.failedPinAttempts >= 3);
      const noPin = users.filter((u) => !u.pinHash);
      if (locked.length) alerts.push({ id: "adm-locked", severity: "critical", area: "Admin", title: `${locked.length} user(s) locked out after wrong PINs`, detail: locked.map((u) => u.name).join(", "), href: "/team" });
      if (failing.length) alerts.push({ id: "adm-failing", severity: "warning", area: "Admin", title: `${failing.length} user(s) with repeated wrong PINs`, href: "/team" });
      if (noPin.length) alerts.push({ id: "adm-nopin", severity: "info", area: "Admin", title: `${noPin.length} active user(s) can't sign in yet (no PIN)`, href: "/team" });
      const expiring = (await ctx.db.query("profileAssignments").collect()).filter((a) => a.kind === "backup" && a.endAt && a.endAt > now && a.endAt < now + 3 * DAY_MS);
      if (expiring.length) alerts.push({ id: "adm-backup", severity: "info", area: "Admin", title: `${expiring.length} temporary profile assignment(s) end within 3 days`, href: "/profiles" });
    }

    // Possible RBAC probing: refused actions in the last 24 hours.
    if (v.can("audit.read") && (v.can("team.manage") || v.hasRole("owner"))) {
      const denied = await ctx.db
        .query("auditEvents")
        .withIndex("by_action", (q) => q.eq("action", "security.denied").gte("at", now - DAY_MS))
        .collect();
      if (denied.length) {
        const who = [...new Set(denied.map((e) => e.actorName))];
        alerts.push({
          id: "adm-denied",
          severity: denied.length >= 5 ? "critical" : "warning",
          area: "Admin",
          title: `${denied.length} refused action(s) in the last 24h`,
          detail: who.slice(0, 3).join(", "),
          href: "/audit?action=security.denied",
        });
      }
    }

    const rank = { critical: 0, warning: 1, info: 2 };
    return alerts.sort((a, b) => rank[a.severity] - rank[b.severity]);
  },
});
