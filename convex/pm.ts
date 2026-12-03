import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { audit, fail, type Viewer } from "./lib/core";
import {
  assertAssignable,
  canManageProjects,
  canSeeProject,
  DAY_MS,
  isAgencyWide,
  loadProject,
  loadTiming,
  mondayOf,
  requireManager,
  riskReasons,
  stageFields,
  userNames,
  utcDay,
} from "./lib/delivery";
import { authedMutation, authedQuery } from "./lib/functions";
import { projectStageValidator } from "./schema";

// PAGE-PM-WORKSPACE-01: the PM's daily command centre. Reads existing client,
// project and deliverable records; PM updates are written to the project and
// to the audit trail, never as a parallel copy.

type Stage = Doc<"projects">["stage"];
const OPEN = (s: Stage) => s !== "completed";
const ACTIVE_STAGES = new Set<Stage>(["pm_handoff", "waiting_assets", "production", "client_review", "revisions"]);

function statusOf(stage: Stage) {
  switch (stage) {
    case "completed":
      return "completed" as const;
    case "on_hold":
      return "on_hold" as const;
    case "planning":
      return "planning" as const;
    case "production":
    case "revisions":
      return "in_progress" as const;
    case "waiting_assets":
    case "client_review":
      return "waiting" as const;
    default:
      return "active" as const;
  }
}

/** Owner/BUH/Admin see every PM's work; PMs and Production Leads see their scope. */
function requireWorkspace(viewer: Viewer) {
  viewer.require("projects.read");
  if (!canManageProjects(viewer) && !isAgencyWide(viewer)) fail("You don't have permission to open the PM Workspace.");
}

async function latestUpdate(ctx: QueryCtx, projectId: Id<"projects">) {
  const e = await ctx.db
    .query("auditEvents")
    .withIndex("by_entity", (q) => q.eq("entityType", "project").eq("entityId", projectId))
    .order("desc")
    .first();
  return e ? { at: e.at, by: e.actorName, summary: e.summary } : undefined;
}

export const workspace = authedQuery({
  args: {
    pmId: v.optional(v.union(v.id("users"), v.literal("all"))), // default: own work for PMs, all for management
    from: v.optional(v.number()),
    to: v.optional(v.number()), // inclusive day
  },
  handler: async (ctx, args) => {
    const viewer = ctx.viewer;
    requireWorkspace(viewer);
    const now = Date.now();
    const today = utcDay(now);
    const timing = await loadTiming(ctx);
    const me = viewer.user._id;
    const pmFilter = args.pmId ?? (viewer.hasRole("pm") ? me : "all");
    const toEnd = args.to !== undefined ? args.to + DAY_MS - 1 : undefined;

    const source =
      pmFilter === "all"
        ? await ctx.db.query("projects").collect()
        : await ctx.db.query("projects").withIndex("by_pm", (q) => q.eq("pmId", pmFilter)).collect();
    const scoped: Doc<"projects">[] = [];
    for (const p of source) if (await canSeeProject(ctx, viewer, p)) scoped.push(p);

    // Week-on-week trends use the PM filter but ignore the date range.
    const week = mondayOf(now);
    const completedAt = (p: Doc<"projects">) => p.completedAt ?? (p.stage === "completed" ? p.forecastUpdatedAt : undefined);
    const between = (x: number | undefined, a: number, b: number) => x !== undefined && x >= a && x < b;
    const trends = {
      completedThisWeek: scoped.filter((p) => between(completedAt(p), week, week + 7 * DAY_MS)).length,
      completedLastWeek: scoped.filter((p) => between(completedAt(p), week - 7 * DAY_MS, week)).length,
      newThisWeek: scoped.filter((p) => p._creationTime >= week).length,
      dueYesterday: scoped.filter((p) => p.dueAt !== undefined && p.dueAt === today - DAY_MS).length,
    };

    // Date range: completed work by completion date; open work due by the end of
    // the range (overdue and undated work always shows — it still needs doing).
    const inRange = scoped.filter((p) => {
      if (p.stage === "completed") {
        const at = completedAt(p);
        return (args.from === undefined || (at ?? 0) >= args.from) && (toEnd === undefined || (at ?? 0) <= toEnd);
      }
      return toEnd === undefined || p.dueAt === undefined || p.dueAt <= toEnd;
    });
    const hiddenLater = scoped.filter((p) => OPEN(p.stage) && toEnd !== undefined && p.dueAt !== undefined && p.dueAt > toEnd).length;

    const clients = new Map<Id<"clients">, Doc<"clients"> | null>();
    for (const p of inRange) if (!clients.has(p.clientId)) clients.set(p.clientId, await ctx.db.get(p.clientId));
    const deliverables = new Map<Id<"projects">, Doc<"deliverables">[]>();
    for (const p of inRange) {
      deliverables.set(p._id, (await ctx.db.query("deliverables").withIndex("by_project", (q) => q.eq("projectId", p._id)).collect()).filter((d) => d.stage !== "cancelled"));
    }
    const name = await userNames(ctx, [...inRange.flatMap((p) => [p.pmId, p.leadEditorId]), ...[...deliverables.values()].flat().map((d) => d.editorId)]);
    const canEdit = canManageProjects(viewer) && viewer.can("projects.write");
    const seesClients = viewer.can("clients.read");

    const rows = [];
    for (const p of inRange) {
      const ds = deliverables.get(p._id) ?? [];
      const editorId = p.leadEditorId ?? ds.find((d) => d.editorId && d.stage !== "completed")?.editorId;
      const client = clients.get(p.clientId);
      const risks = riskReasons(p, timing.staleDays, now);
      const open = OPEN(p.stage);
      const attention = [...risks];
      if (open && p.stage !== "on_hold") {
        if (p.dueAt !== undefined && p.dueAt >= today && p.dueAt < today + DAY_MS) attention.push("Due today");
        if (!p.nextAction) attention.push("No next action");
        if ((p.stage === "production" || p.stage === "revisions") && !editorId) attention.push("No editor assigned");
        if (p.nextActionDueAt !== undefined && p.nextActionDueAt < today) attention.push("Next action overdue");
        if (p.revisionsIncluded !== undefined && p.revisionRound > p.revisionsIncluded) attention.push("Beyond included revisions");
      }
      const last = await latestUpdate(ctx, p._id);
      rows.push({
        _id: p._id,
        code: p.code,
        title: p.title,
        scope: p.scope,
        client: { _id: p.clientId, name: client?.name ?? "—", code: client?.code ?? "", linkable: seesClients },
        stage: p.stage,
        status: statusOf(p.stage),
        priority: p.priority,
        dueAt: p.dueAt,
        overdue: open && p.dueAt !== undefined && p.dueAt < today,
        dueToday: open && p.stage !== "on_hold" && p.dueAt !== undefined && p.dueAt >= today && p.dueAt < today + DAY_MS,
        nextAction: p.nextAction,
        nextActionDueAt: p.nextActionDueAt,
        waitingSince: p.waitingSince,
        completedAt: completedAt(p),
        lastUpdateAt: Math.max(last?.at ?? 0, p.forecastUpdatedAt),
        lastUpdateBy: last?.by,
        pmId: p.pmId,
        pmName: name(p.pmId),
        editorId,
        editorName: name(editorId),
        deliverablesDone: ds.filter((d) => d.stage === "completed").length,
        deliverablesTotal: ds.length,
        revisionRound: p.revisionRound,
        attention: open ? [...new Set(attention)] : [],
      });
    }

    // Today's priorities: the few things to do first, most urgent on top.
    const pRank = { urgent: 0, high: 1, normal: 2 } as const;
    type Priority = { key: string; projectId: Id<"projects">; title: string; detail: string; level: "high" | "medium" | "low"; checkable: boolean };
    const priorities: Priority[] = [];
    for (const r of rows) {
      if (r.status === "completed" || r.stage === "on_hold") continue;
      const label = `${r.title} (${r.client.name})`;
      if (r.nextAction && (r.nextActionDueAt === undefined ? r.dueAt !== undefined && r.dueAt <= today : r.nextActionDueAt <= today)) {
        priorities.push({ key: `na-${r._id}`, projectId: r._id, title: r.nextAction, detail: label, level: r.priority === "normal" ? "medium" : "high", checkable: true });
      } else if (r.overdue) {
        priorities.push({ key: `od-${r._id}`, projectId: r._id, title: "Overdue — agree a new date or deliver", detail: label, level: "high", checkable: false });
      } else if (r.dueToday) {
        priorities.push({ key: `dt-${r._id}`, projectId: r._id, title: "Deliver today", detail: label, level: "high", checkable: false });
      }
      if (r.stage === "waiting_assets" && r.waitingSince !== undefined && now - r.waitingSince >= 2 * DAY_MS) {
        priorities.push({ key: `fu-${r._id}`, projectId: r._id, title: "Follow up with the client", detail: `${label} · waiting ${Math.floor((now - r.waitingSince) / DAY_MS)} days`, level: "medium", checkable: false });
      }
      if (r.attention.includes("No editor assigned")) {
        priorities.push({ key: `ed-${r._id}`, projectId: r._id, title: "Assign an editor", detail: label, level: "medium", checkable: false });
      }
    }
    const lRank = { high: 0, medium: 1, low: 2 };
    priorities.sort((a, b) => lRank[a.level] - lRank[b.level]);

    const open = rows.filter((r) => r.status !== "completed");
    const upcoming = open
      .filter((r) => r.dueAt !== undefined && r.stage !== "on_hold")
      .sort((a, b) => a.dueAt! - b.dueAt! || pRank[a.priority] - pRank[b.priority])
      .slice(0, 6)
      .map((r) => ({ projectId: r._id, title: r.title, client: r.client.name, dueAt: r.dueAt!, priority: r.priority, overdue: r.overdue }));

    // Editor load across the open work orders in view.
    const load = new Map<string, { editorId: Id<"users"> | null; name: string; projects: number; openDeliverables: number; overdue: number }>();
    for (const r of open) {
      const key = r.editorId ?? "none";
      const row = load.get(key) ?? { editorId: r.editorId ?? null, name: r.editorName ?? "Unassigned", projects: 0, openDeliverables: 0, overdue: 0 };
      row.projects++;
      row.openDeliverables += r.deliverablesTotal - r.deliverablesDone;
      if (r.overdue) row.overdue++;
      load.set(key, row);
    }
    const mix = {
      production: open.filter((r) => r.stage === "production").length,
      revisions: open.filter((r) => r.stage === "revisions").length,
      waiting: open.filter((r) => r.stage === "waiting_assets" || r.stage === "client_review").length,
      other: open.filter((r) => !["production", "revisions", "waiting_assets", "client_review"].includes(r.stage)).length,
    };

    // PM options: management sees every PM; a PM sees themselves plus PMs on work they can see.
    const pmIds = new Set<Id<"users">>();
    if (isAgencyWide(viewer) || viewer.hasRole("owner") || viewer.hasRole("buh")) {
      for (const u of await ctx.db.query("users").withIndex("by_status", (q) => q.eq("status", "active")).collect()) if (u.roles.includes("pm")) pmIds.add(u._id);
    } else {
      if (viewer.hasRole("pm")) pmIds.add(me);
      for (const p of await ctx.db.query("projects").collect()) if (p.pmId && (await canSeeProject(ctx, viewer, p))) pmIds.add(p.pmId);
    }
    const pmName = await userNames(ctx, [...pmIds]);

    return {
      rows: rows.sort((a, b) => (a.status === "completed" ? 1 : 0) - (b.status === "completed" ? 1 : 0) || (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) || pRank[a.priority] - pRank[b.priority]),
      trends,
      hiddenLater,
      today,
      priorities: priorities.slice(0, 8),
      upcoming,
      workload: [...load.values()].sort((a, b) => b.projects - a.projects),
      mix,
      activeStages: [...ACTIVE_STAGES],
      pmFilter,
      pmOptions: [...pmIds].map((id) => ({ _id: id, name: pmName(id) ?? "—", me: id === me })).sort((a, b) => a.name.localeCompare(b.name)),
      canEdit,
    };
  },
});

// Editors and production leads a PM can assign.
export const editorOptions = authedQuery({
  args: {},
  handler: async (ctx) => {
    requireWorkspace(ctx.viewer);
    const users = await ctx.db.query("users").withIndex("by_status", (q) => q.eq("status", "active")).collect();
    return users.filter((u) => u.roles.includes("editor") || u.roles.includes("production_lead")).map((u) => ({ _id: u._id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name));
  },
});

// One quick update from the workspace row. Only the fields sent change; each
// change is recorded with before → after so history is never overwritten.
export const quickUpdate = authedMutation({
  args: {
    projectId: v.id("projects"),
    stage: v.optional(projectStageValidator),
    priority: v.optional(v.union(v.literal("normal"), v.literal("high"), v.literal("urgent"))),
    dueAt: v.optional(v.union(v.number(), v.null())), // null clears
    leadEditorId: v.optional(v.union(v.id("users"), v.null())),
    nextAction: v.optional(v.union(v.string(), v.null())),
    nextActionDueAt: v.optional(v.union(v.number(), v.null())),
    note: v.optional(v.string()), // why, e.g. "client asked for more time"
  },
  handler: async (ctx, { projectId, note, ...input }) => {
    requireManager(ctx.viewer);
    const project = await loadProject(ctx, ctx.viewer, projectId);
    const now = Date.now();
    const patch: Partial<Doc<"projects">> = {};
    if (input.stage !== undefined) Object.assign(patch, stageFields(project, input.stage, now));
    if (input.priority !== undefined) patch.priority = input.priority;
    if (input.dueAt !== undefined) {
      if (input.dueAt !== null && project.startAt && input.dueAt < project.startAt) fail("The deadline can't be before the start date.");
      patch.dueAt = input.dueAt ?? undefined;
    }
    if (input.leadEditorId !== undefined) {
      await assertAssignable(ctx, input.leadEditorId ?? undefined, ["editor", "production_lead"], "editor");
      patch.leadEditorId = input.leadEditorId ?? undefined;
    }
    if (input.nextAction !== undefined) {
      const text = input.nextAction?.trim();
      if (text && text.length > 200) fail("Keep the next action under 200 characters.");
      patch.nextAction = text || undefined;
      if (!text) patch.nextActionDueAt = undefined;
    }
    if (input.nextActionDueAt !== undefined) {
      const action = "nextAction" in patch ? patch.nextAction : project.nextAction;
      patch.nextActionDueAt = action ? (input.nextActionDueAt ?? undefined) : undefined;
    }
    const tracked = ["stage", "priority", "dueAt", "leadEditorId", "nextAction", "nextActionDueAt"] as const;
    const changed = tracked.filter((k) => k in patch && JSON.stringify(project[k] ?? null) !== JSON.stringify(patch[k] ?? null));
    if (!changed.length) return null;
    await ctx.db.patch(projectId, { ...patch, forecastUpdatedAt: now });
    const words: Record<(typeof tracked)[number], string> = {
      stage: "stage",
      priority: "priority",
      dueAt: "deadline",
      leadEditorId: "editor",
      nextAction: "next action",
      nextActionDueAt: "next action date",
    };
    await audit(ctx, ctx.viewer.user, {
      action: changed.length === 1 && changed[0] === "stage" ? "project.stage_changed" : "project.updated",
      entityType: "project",
      entityId: projectId,
      entityCode: project.code,
      clientId: project.clientId,
      summary: `${project.code}: ${changed.includes("stage") ? `${project.stage} → ${patch.stage}` : ""}${changed.includes("stage") && changed.length > 1 ? "; " : ""}${changed.filter((k) => k !== "stage").map((k) => `updated ${words[k]}`).join(", ")} (PM Workspace)`,
      before: Object.fromEntries(changed.map((k) => [k, project[k]])),
      after: Object.fromEntries(changed.map((k) => [k, patch[k]])),
      reason: note?.trim() || undefined,
    });
    return null;
  },
});

// Tick off a next action from Today's Priorities. The text stays in history.
export const completeNextAction = authedMutation({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    requireManager(ctx.viewer);
    const project = await loadProject(ctx, ctx.viewer, projectId);
    if (!project.nextAction) return null;
    await ctx.db.patch(projectId, { nextAction: undefined, nextActionDueAt: undefined, forecastUpdatedAt: Date.now() });
    await audit(ctx, ctx.viewer.user, {
      action: "project.next_action_done",
      entityType: "project",
      entityId: projectId,
      entityCode: project.code,
      clientId: project.clientId,
      summary: `${project.code}: done — ${project.nextAction}`,
      before: { nextAction: project.nextAction, nextActionDueAt: project.nextActionDueAt },
    });
    return null;
  },
});
