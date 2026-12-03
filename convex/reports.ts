import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { audit, fail, profileScope } from "./lib/core";
import { canSeeProject, contractPlan, DAY_MS, milestoneForecast, utcDay } from "./lib/delivery";
import { authedMutation, authedQuery } from "./lib/functions";
import { milestoneMoney, poolsOf } from "./lib/ledger";
import {
  clientCredit,
  convertedAt,
  dailyBidTarget,
  dayRange,
  funnel,
  ratio,
  seesAllSellers,
  targetFor,
  userTargets,
  visibleProfiles,
} from "./lib/reporting";
import { targetMetricValidator } from "./schema";

const OPEN_LEAD = new Set(["active", "awaiting_reply", "on_hold"]);

/** Inclusive end of the last selected day. */
const endOf = (to: number) => to + DAY_MS - 1;

async function currentAssignments(ctx: QueryCtx, userId: Id<"users">) {
  const now = Date.now();
  const rows = await ctx.db.query("profileAssignments").withIndex("by_user", (q) => q.eq("userId", userId)).collect();
  const live = rows.filter((a) => a.startAt <= now && (!a.endAt || a.endAt > now));
  return Promise.all(live.map(async (a) => ({ profileId: a.profileId, kind: a.kind, name: (await ctx.db.get(a.profileId))?.name ?? "—" })));
}

async function sellerStats(
  ctx: QueryCtx,
  userId: Id<"users">,
  from: number,
  to: number,
  profileFilter?: (id: Id<"upworkProfiles">) => boolean,
) {
  const bids = (
    await ctx.db.query("bids").withIndex("by_bidder", (q) => q.eq("bidderId", userId).gte("submittedAt", from).lte("submittedAt", to)).collect()
  ).filter((b) => !profileFilter || profileFilter(b.profileId));
  const clients = (await ctx.db.query("clients").collect()).filter(
    (c) => c.sellerId === userId && (!profileFilter || profileFilter(c.profileId)),
  );
  const converted = clients.filter((c) => convertedAt(c) >= from && convertedAt(c) <= to);
  let salesValueCents = 0;
  let releasedCents = 0;
  const credits = [];
  for (const c of clients) {
    const credit = await clientCredit(ctx, c, from, to);
    if (converted.includes(c)) salesValueCents += credit.salesValueCents;
    releasedCents += credit.sellerReleasedCents;
    credits.push(credit);
  }
  return { bids, funnel: funnel(bids), clients, converted, salesValueCents, releasedCents, credits };
}

// ── All bidders (PAGE-BIDDER-DASHBOARD-01) ─────────────────────────────────

export const bidders = authedQuery({
  args: { from: v.number(), to: v.number(), profileId: v.optional(v.id("upworkProfiles")), bidderId: v.optional(v.id("users")) },
  handler: async (ctx, args) => {
    ctx.viewer.require("reports.read");
    const to = endOf(args.to);
    const all = seesAllSellers(ctx.viewer);
    const users = await ctx.db.query("users").collect();
    let sellers = all ? users.filter((u) => u.roles.includes("bidder")) : [ctx.viewer.user];
    // Anyone with bids or clients in history still appears (e.g. a former bidder).
    if (all) {
      const bidderIds = new Set((await ctx.db.query("bids").withIndex("by_submitted", (q) => q.gte("submittedAt", args.from).lte("submittedAt", to)).collect()).map((b) => b.bidderId));
      sellers = users.filter((u) => u.roles.includes("bidder") || bidderIds.has(u._id));
    }
    if (args.bidderId) sellers = sellers.filter((u) => u._id === args.bidderId);
    const scope = await profileScope(ctx, ctx.viewer.user);
    if (args.profileId && scope !== "all" && !scope.has(args.profileId)) fail("You don't have access to that Upwork profile.");
    const profileFilter = args.profileId ? (id: Id<"upworkProfiles">) => id === args.profileId : undefined;

    const rows = await Promise.all(sellers.map(async (u) => {
      const s = await sellerStats(ctx, u._id, args.from, to, profileFilter);
      const assignments = (await currentAssignments(ctx, u._id)).filter((a) => a.kind !== "pm");
      const bidTarget = targetFor((await userTargets(ctx, u._id)).filter((t) => t.metric === "bids"), args.from, args.to);
      return {
        _id: u._id,
        name: u.name,
        status: u.status,
        profiles: assignments.map((a) => `${a.name}${a.kind === "backup" ? " (backup)" : ""}`),
        ...s.funnel,
        clientsConverted: s.converted.length,
        salesValueCents: s.salesValueCents,
        releasedCents: s.releasedCents,
        conversionRate: ratio(s.converted.length, s.funnel.bids),
        hireRate: ratio(s.funnel.hires, s.funnel.bids),
        viewRate: ratio(s.funnel.viewed, s.funnel.bids),
        bidTarget,
      };
    }));
    rows.sort((a, b) => b.bids - a.bids || a.name.localeCompare(b.name));
    const sum = (k: "bids" | "connects" | "viewed" | "interviews" | "hires" | "clientsConverted" | "releasedCents" | "salesValueCents") =>
      rows.reduce((s, r) => s + r[k], 0);
    return {
      rows,
      totals: {
        bids: sum("bids"),
        connects: sum("connects"),
        viewed: sum("viewed"),
        interviews: sum("interviews"),
        hires: sum("hires"),
        clientsConverted: sum("clientsConverted"),
        releasedCents: sum("releasedCents"),
        salesValueCents: sum("salesValueCents"),
      },
      seesAll: all,
      canSetTargets: ctx.viewer.can("profiles.manage"),
    };
  },
});

// ── One bidder (PAGE-BIDDER-DETAIL-01) ─────────────────────────────────────

export const bidder = authedQuery({
  args: { userId: v.id("users"), from: v.number(), to: v.number() },
  handler: async (ctx, args) => {
    ctx.viewer.require("reports.read");
    if (args.userId !== ctx.viewer.user._id && !seesAllSellers(ctx.viewer)) fail("You can only see your own performance.");
    const user = await ctx.db.get(args.userId);
    if (!user) fail("User not found.");
    const to = endOf(args.to);
    const span = to - args.from + 1;
    const s = await sellerStats(ctx, user._id, args.from, to);
    const prev = await sellerStats(ctx, user._id, args.from - span, args.from - 1);
    const assignments = await currentAssignments(ctx, user._id);

    // Daily series by submission date.
    const days = dayRange(args.from, args.to);
    const series = days.map((day) => {
      const f = funnel(s.bids.filter((b) => b.submittedAt >= day && b.submittedAt < day + DAY_MS));
      return { day, ...f, clients: s.converted.filter((c) => convertedAt(c) >= day && convertedAt(c) < day + DAY_MS).length };
    });

    // Per-profile breakdown (bid profile; client profile for conversions and earnings).
    const profileIds = new Set<Id<"upworkProfiles">>([...s.bids.map((b) => b.profileId), ...s.clients.map((c) => c.profileId), ...assignments.map((a) => a.profileId)]);
    const byProfile = [];
    for (const pid of profileIds) {
      const f = funnel(s.bids.filter((b) => b.profileId === pid));
      const credits = s.credits.filter((c) => c.client.profileId === pid);
      const assignment = assignments.find((a) => a.profileId === pid);
      byProfile.push({
        profileId: pid,
        name: (await ctx.db.get(pid))?.name ?? "—",
        role: assignment?.kind,
        ...f,
        converted: s.converted.filter((c) => c.profileId === pid).length,
        releasedCents: credits.reduce((t, c) => t + c.sellerReleasedCents, 0),
      });
    }
    byProfile.sort((a, b) => b.bids - a.bids);

    // Targets & attainment.
    const targets = await userTargets(ctx, user._id);
    const metric = (m: Doc<"targets">["metric"]) => targetFor(targets.filter((t) => t.metric === m), args.from, args.to);
    const attainment = {
      bids: { actual: s.funnel.bids, target: metric("bids") },
      new_clients: { actual: s.converted.length, target: metric("new_clients") },
      sales_value: { actual: s.salesValueCents, target: metric("sales_value") },
      released: { actual: s.releasedCents, target: metric("released") },
    };

    // Clients credited to this seller (all time), with period releases.
    const clients = await Promise.all(
      s.credits
        .sort((a, b) => convertedAt(b.client) - convertedAt(a.client))
        .map(async (c) => ({
          _id: c.client._id,
          code: c.client.code,
          name: c.client.name,
          status: c.client.status,
          profileName: (await ctx.db.get(c.client.profileId))?.name ?? "—",
          convertedAt: convertedAt(c.client),
          salesValueCents: c.salesValueCents,
          releasedCents: c.sellerReleasedCents,
        })),
    );

    // Leads, follow-ups and activity.
    const leads = await ctx.db.query("leads").withIndex("by_owner", (q) => q.eq("ownerId", user._id)).collect();
    const today = utcDay(Date.now());
    const missed = leads
      .filter((l) => OPEN_LEAD.has(l.outcome) && l.nextFollowUpAt !== undefined && l.nextFollowUpAt < today)
      .sort((a, b) => (a.nextFollowUpAt ?? 0) - (b.nextFollowUpAt ?? 0))
      .map((l) => ({ _id: l._id, code: l.code, clientName: l.clientName, nextFollowUpAt: l.nextFollowUpAt!, stage: l.stage }));
    const activities = await ctx.db
      .query("leadActivities")
      .withIndex("by_actor", (q) => q.eq("byId", user._id).gte("at", args.from).lte("at", to))
      .order("desc")
      .take(30);
    const events = await ctx.db
      .query("auditEvents")
      .withIndex("by_actor", (q) => q.eq("actorId", user._id).gte("at", args.from).lte("at", to))
      .order("desc")
      .take(30);
    const leadCodes = new Map(leads.map((l) => [l._id, { code: l.code, clientName: l.clientName }]));
    const activity = [
      ...activities.map((a) => ({
        at: a.at,
        kind: a.type as string,
        text: a.summary,
        leadId: a.leadId,
        ref: leadCodes.get(a.leadId)?.code,
      })),
      ...events
        .filter((e) => e.entityType === "bid" || e.entityType === "client")
        .map((e) => ({ at: e.at, kind: e.action, text: e.summary, leadId: undefined, ref: e.entityCode })),
    ]
      .sort((a, b) => b.at - a.at)
      .slice(0, 30);

    return {
      user: { _id: user._id, name: user.name, title: user.title, status: user.status, roles: user.roles },
      assignments,
      kpis: {
        ...s.funnel,
        clientsConverted: s.converted.length,
        salesValueCents: s.salesValueCents,
        releasedCents: s.releasedCents,
        conversionRate: ratio(s.converted.length, s.funnel.bids),
        responseRate: ratio(s.funnel.replied, s.funnel.bids),
      },
      previous: { bids: prev.funnel.bids, connects: prev.funnel.connects, releasedCents: prev.releasedCents },
      series,
      byProfile,
      attainment,
      clients,
      leadOutcomes: {
        active: leads.filter((l) => OPEN_LEAD.has(l.outcome)).length,
        won: leads.filter((l) => l.outcome === "won" || l.outcome === "converted").length,
        interviewsOpen: s.bids.filter((b) => b.proposalStatus === "interviewed").length,
        lost: leads.filter((l) => l.outcome === "rejected" || l.outcome === "ghosted").length,
      },
      missed,
      activity,
      isSelf: user._id === ctx.viewer.user._id,
    };
  },
});

// ── Targets ─────────────────────────────────────────────────────────────────

export const targets = authedQuery({
  args: {},
  handler: async (ctx) => {
    ctx.viewer.require("reports.read");
    const rows = await ctx.db.query("targets").collect();
    const visible = seesAllSellers(ctx.viewer) ? rows : rows.filter((r) => r.userId === ctx.viewer.user._id);
    return Promise.all(
      visible
        .sort((a, b) => b.effectiveFrom - a.effectiveFrom)
        .map(async (r) => ({
          ...r,
          userName: r.userId ? (await ctx.db.get(r.userId))?.name : undefined,
          profileName: r.profileId ? (await ctx.db.get(r.profileId))?.name : undefined,
          setByName: (await ctx.db.get(r.setBy))?.name ?? "—",
        })),
    );
  },
});

// Setting a target supersedes the current one from the new effective date; history is kept.
export const setTarget = authedMutation({
  args: {
    metric: targetMetricValidator,
    period: v.union(v.literal("daily"), v.literal("monthly")),
    userId: v.optional(v.id("users")),
    profileId: v.optional(v.id("upworkProfiles")),
    value: v.number(),
    effectiveFrom: v.number(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("profiles.manage");
    if (Boolean(args.userId) === Boolean(args.profileId)) fail("Set a target for one bidder or one profile.");
    if (!Number.isFinite(args.value) || args.value < 0 || !Number.isInteger(args.value)) fail("Enter a target of 0 or more.");
    if (args.metric === "bids" && args.period !== "daily" && args.value > 10000) fail("That bid target looks too high.");
    if (args.userId) {
      const u = await ctx.db.get(args.userId);
      if (!u) fail("User not found.");
    }
    if (args.profileId && !(await ctx.db.get(args.profileId))) fail("Profile not found.");
    const existing = args.userId
      ? await ctx.db.query("targets").withIndex("by_user", (q) => q.eq("userId", args.userId).eq("metric", args.metric)).collect()
      : await ctx.db.query("targets").withIndex("by_profile", (q) => q.eq("profileId", args.profileId).eq("metric", args.metric)).collect();
    for (const t of existing) {
      if (t.effectiveFrom >= args.effectiveFrom && !t.effectiveTo) fail("A target already starts on or after that date. Pick a later date.");
      if (!t.effectiveTo || t.effectiveTo >= args.effectiveFrom) {
        if (t.effectiveFrom < args.effectiveFrom) await ctx.db.patch(t._id, { effectiveTo: args.effectiveFrom - DAY_MS });
      }
    }
    const id = await ctx.db.insert("targets", { ...args, note: args.note?.trim() || undefined, setBy: ctx.viewer.user._id });
    const who = args.userId ? (await ctx.db.get(args.userId))?.name : (await ctx.db.get(args.profileId!))?.name;
    await audit(ctx, ctx.viewer.user, {
      action: "target.set",
      entityType: "target",
      entityId: id,
      summary: `Target for ${who}: ${args.metric} ${args.period} = ${args.value} from ${new Date(args.effectiveFrom).toISOString().slice(0, 10)}`,
      after: args,
    });
    return id;
  },
});

// ── Agency Operations Overview (PAGE-AGENCY-OVERVIEW-01) ───────────────────

export const overview = authedQuery({
  args: { from: v.number(), to: v.number(), profileId: v.optional(v.id("upworkProfiles")) },
  handler: async (ctx, args) => {
    ctx.viewer.require("reports.read");
    const to = endOf(args.to);
    const now = Date.now();
    const today = utcDay(now);
    let profiles = await visibleProfiles(ctx, ctx.viewer);
    if (args.profileId) {
      if (!profiles.some((p) => p._id === args.profileId)) fail("You don't have access to that Upwork profile.");
      profiles = profiles.filter((p) => p._id === args.profileId);
    }
    const inScope = new Set(profiles.map((p) => p._id));
    const users = new Map((await ctx.db.query("users").collect()).map((u) => [u._id, u]));
    const name = (id?: Id<"users">) => (id ? users.get(id)?.name : undefined);

    // Sales pipeline per profile, for the period.
    const pipeline = [];
    let leadsTotal = 0;
    let interviewsTotal = 0;
    const allLeads: Doc<"leads">[] = [];
    for (const p of profiles) {
      const bids = await ctx.db.query("bids").withIndex("by_profile", (q) => q.eq("profileId", p._id).gte("submittedAt", args.from).lte("submittedAt", to)).collect();
      const leads = await ctx.db.query("leads").withIndex("by_profile", (q) => q.eq("profileId", p._id)).collect();
      allLeads.push(...leads);
      const newLeads = leads.filter((l) => l.leadDate >= args.from && l.leadDate <= to);
      const f = funnel(bids);
      const assignments = await ctx.db.query("profileAssignments").withIndex("by_profile", (q) => q.eq("profileId", p._id)).collect();
      const bidderNow = assignments.find((a) => a.kind === "bidder" && a.startAt <= now && (!a.endAt || a.endAt > now));
      leadsTotal += newLeads.length;
      interviewsTotal += f.interviews;
      const bidTarget = targetFor(
        (await ctx.db.query("targets").withIndex("by_profile", (q) => q.eq("profileId", p._id).eq("metric", "bids")).collect()),
        args.from,
        args.to,
      );
      pipeline.push({ profileId: p._id, name: p.name, bids: f.bids, bidTarget, leads: newLeads.length, interviews: f.interviews, hires: f.hires, owner: name(bidderNow?.userId) });
    }

    // Projects & delivery (projects the viewer may see, within profile scope).
    const projects: Doc<"projects">[] = [];
    if (ctx.viewer.can("projects.read")) {
      for (const p of profiles) {
        for (const pr of await ctx.db.query("projects").withIndex("by_profile", (q) => q.eq("profileId", p._id)).collect()) {
          if (await canSeeProject(ctx, ctx.viewer, pr)) projects.push(pr);
        }
      }
    }
    const open = projects.filter((p) => p.stage !== "completed");
    const stageCounts = new Map<string, { count: number; overdue: number; high: number; waiting: number }>();
    const attention: { priority: "high" | "medium"; title: string; blocker: string; owner?: string; href: string; action: string }[] = [];
    let atRiskProjects = 0;
    let overdueWork = 0;
    let deliveriesDue = 0;
    let deliveriesDone = 0;
    for (const p of open) {
      const row = stageCounts.get(p.stage) ?? { count: 0, overdue: 0, high: 0, waiting: 0 };
      row.count++;
      const overdue = p.dueAt !== undefined && p.dueAt < today;
      if (overdue) row.overdue++;
      if (p.priority !== "normal") row.high++;
      if (p.stage === "waiting_assets") row.waiting++;
      stageCounts.set(p.stage, row);
      const client = await ctx.db.get(p.clientId);
      const risks = [p.blocker, p.stage === "waiting_assets" ? "Client assets missing" : undefined, overdue ? "Past due date" : undefined].filter(Boolean) as string[];
      if (risks.length) {
        atRiskProjects++;
        attention.push({
          priority: overdue || p.priority === "urgent" ? "high" : "medium",
          title: `${client?.name ?? "—"} — ${p.title}`,
          blocker: risks.join(" · "),
          owner: name(p.pmId),
          href: `/projects/${p._id}`,
          action: "Open project",
        });
      }
      const ds = await ctx.db.query("deliverables").withIndex("by_project", (q) => q.eq("projectId", p._id)).collect();
      for (const d of ds) {
        if (d.stage === "cancelled") continue;
        if (d.dueAt !== undefined && d.dueAt < today && d.stage !== "completed") overdueWork++;
        if (d.dueAt !== undefined && d.dueAt >= today && d.dueAt < today + DAY_MS) {
          deliveriesDue++;
          if (d.stage === "completed") deliveriesDone++;
        }
      }
    }

    // Leads needing attention.
    const openLeads = allLeads.filter((l) => OPEN_LEAD.has(l.outcome));
    const overdueFollowUps = openLeads.filter((l) => l.nextFollowUpAt !== undefined && l.nextFollowUpAt < today);
    for (const l of overdueFollowUps.slice(0, 10)) {
      attention.push({
        priority: today - (l.nextFollowUpAt ?? today) > 3 * DAY_MS ? "high" : "medium",
        title: `${l.clientName} — ${l.code}`,
        blocker: `Follow-up overdue since ${new Date(l.nextFollowUpAt!).toISOString().slice(0, 10)}`,
        owner: name(l.ownerId),
        href: `/leads/${l._id}`,
        action: "View lead",
      });
    }
    const wonNotConverted = allLeads.filter((l) => l.outcome === "won" && !l.clientId);
    for (const l of wonNotConverted) {
      attention.push({ priority: "medium", title: `${l.clientName} — ${l.code}`, blocker: "Won but not converted to a client", owner: name(l.ownerId), href: `/leads/${l._id}`, action: "Convert" });
    }

    // Finance signals for those allowed to see them.
    let availableCents: number | undefined;
    if (ctx.viewer.can("finance.read")) {
      const events = (await Promise.all(profiles.map((p) => ctx.db.query("financialEvents").withIndex("by_profile", (q) => q.eq("profileId", p._id)).collect()))).flat();
      availableCents = poolsOf(events).available;
      const unreconciled = (
        await Promise.all((["matched", "unmatched"] as const).map((status) => ctx.db.query("importRows").withIndex("by_status", (q) => q.eq("status", status)).collect()))
      )
        .flat()
        .filter((r) => inScope.has(r.profileId)).length;
      if (unreconciled) attention.push({ priority: "medium", title: `${unreconciled} imported Upwork row(s)`, blocker: "Awaiting reconciliation", owner: "Finance", href: "/finance/transactions", action: "Reconcile" });
      const refunds = (await ctx.db.query("refundCases").withIndex("by_status", (q) => q.eq("status", "requested")).collect()).filter((r) => inScope.has(r.profileId));
      for (const r of refunds) {
        const c = await ctx.db.get(r.clientId);
        attention.push({ priority: "high", title: `${c?.name ?? "—"} — ${r.code}`, blocker: "Refund requested", owner: "Finance", href: `/clients/${r.clientId}`, action: "Open client" });
      }
    }

    // At-risk billing (assets/date) on running contracts.
    let atRiskBillingCents = 0;
    const activeClients = new Set<Id<"clients">>();
    if (ctx.viewer.can("clients.read")) {
      for (const p of profiles) {
        for (const c of await ctx.db.query("clients").withIndex("by_profile", (q) => q.eq("profileId", p._id)).collect()) {
          if (c.status === "active" || c.status === "trial") activeClients.add(c._id);
          for (const k of await ctx.db.query("contracts").withIndex("by_client", (q) => q.eq("clientId", c._id)).collect()) {
            if (k.status === "ended" || k.billing !== "fixed") continue;
            const plan = await contractPlan(ctx, k);
            for (const m of plan.milestones) {
              if (m.cancelledAt) continue;
              const remaining = m.amountCents - milestoneMoney(plan.ledger.filter((e) => e.milestoneId === m._id)).releasedCents;
              if (remaining > 0 && milestoneForecast(m, now, plan.timing).reliability === "at_risk") atRiskBillingCents += remaining;
            }
          }
        }
      }
    }

    // Today's pulse: bids vs daily targets for active bidders in scope.
    const bidders = [...users.values()].filter((u) => u.status === "active" && u.roles.includes("bidder"));
    const scope = await profileScope(ctx, ctx.viewer.user);
    const pulseBidders = scope === "all" ? bidders : bidders.filter((u) => u._id === ctx.viewer.user._id);
    let bidsToday = 0;
    let bidTargetToday = 0;
    for (const u of pulseBidders) {
      bidsToday += (await ctx.db.query("bids").withIndex("by_bidder", (q) => q.eq("bidderId", u._id).eq("submittedAt", today)).collect()).length;
      bidTargetToday += await dailyBidTarget(ctx, u._id, today);
    }
    const dueToday = openLeads.filter((l) => l.nextFollowUpAt !== undefined && l.nextFollowUpAt >= today && l.nextFollowUpAt < today + DAY_MS).length;
    const followUpsLoggedToday = (
      await Promise.all(
        [...new Set(allLeads.map((l) => l._id))].map((id) => ctx.db.query("leadActivities").withIndex("by_lead", (q) => q.eq("leadId", id).gte("at", today)).collect()),
      )
    )
      .flat()
      .filter((a) => a.type === "follow_up").length;

    const order = { high: 0, medium: 1 };
    return {
      kpis: {
        newLeads: leadsTotal,
        interviews: interviewsTotal,
        activeClients: ctx.viewer.can("clients.read") ? activeClients.size : undefined,
        openProjects: ctx.viewer.can("projects.read") ? open.length : undefined,
        overdueFollowUps: overdueFollowUps.length,
        atRiskProjects,
        overdueWork,
        availableCents,
        atRiskBillingCents: ctx.viewer.can("clients.read") ? atRiskBillingCents : undefined,
      },
      attention: attention.sort((a, b) => order[a.priority] - order[b.priority]).slice(0, 25),
      pulse: {
        bidsToday,
        bidTargetToday,
        deliveriesDue,
        deliveriesDone,
        followUpsDue: dueToday + overdueFollowUps.length,
        followUpsLogged: followUpsLoggedToday,
      },
      pipeline,
      delivery: ["planning", "pm_handoff", "waiting_assets", "production", "client_review", "revisions", "on_hold"].map((stage) => ({ stage, ...(stageCounts.get(stage) ?? { count: 0, overdue: 0, high: 0, waiting: 0 }) })),
      canSeeFinance: ctx.viewer.can("finance.read"),
      canSeeProjects: ctx.viewer.can("projects.read"),
    };
  },
});

