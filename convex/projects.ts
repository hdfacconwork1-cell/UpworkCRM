import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { audit, fail, nextCode, profileScope, type Viewer } from "./lib/core";
import {
  canManageProjects,
  canSeeProject,
  DAY_MS,
  loadContract,
  loadProject,
  loadTiming,
  milestoneForecast,
  STALE_FORECAST_DAYS,
  userNames,
  utcDay,
} from "./lib/delivery";
import { authedMutation, authedQuery } from "./lib/functions";
import { validateUrl } from "./lib/sales";
import { deliverableStageValidator, projectStageValidator } from "./schema";

function requireManager(viewer: Viewer) {
  viewer.require("projects.write");
  if (!canManageProjects(viewer)) fail("Only the Owner, BUH, a PM or the Production Lead can change projects.");
}

// Why a project needs attention. Empty = on track.
function riskReasons(p: Doc<"projects">, staleDays = STALE_FORECAST_DAYS, now = Date.now()) {
  const reasons: string[] = [];
  if (p.stage === "completed") return reasons;
  if (p.blocker) reasons.push(p.blocker);
  if (p.stage === "waiting_assets") reasons.push("Waiting for client assets");
  if (p.dueAt && p.dueAt < utcDay(now)) reasons.push("Past due date");
  if (now - p.forecastUpdatedAt > staleDays * DAY_MS) reasons.push(`Forecast not updated in ${staleDays} days`);
  return reasons;
}

async function assertAssignable(ctx: QueryCtx, id: Id<"users"> | undefined, roles: Doc<"users">["roles"], label: string) {
  if (!id) return;
  const u = await ctx.db.get(id);
  if (!u || u.status !== "active" || !u.roles.some((r) => roles.includes(r))) fail(`Choose an active ${label}.`);
}

// ── Production Operations board (PAGE-PROJECT-LIST-01) ─────────────────────

export const board = authedQuery({
  args: {
    search: v.optional(v.string()),
    mine: v.optional(v.boolean()),
    includeCompleted: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const timing = await loadTiming(ctx);
    ctx.viewer.require("projects.read");
    const me = ctx.viewer.user._id;
    const all = await ctx.db.query("projects").order("desc").collect();
    const visible: Doc<"projects">[] = [];
    for (const p of all) if (await canSeeProject(ctx, ctx.viewer, p)) visible.push(p);

    const deliverables = new Map<Id<"projects">, Doc<"deliverables">[]>();
    for (const p of visible) {
      deliverables.set(
        p._id,
        await ctx.db.query("deliverables").withIndex("by_project", (q) => q.eq("projectId", p._id)).collect(),
      );
    }
    const clients = new Map<Id<"clients">, Doc<"clients"> | null>();
    for (const p of visible) if (!clients.has(p.clientId)) clients.set(p.clientId, await ctx.db.get(p.clientId));
    const name = await userNames(ctx, [
      ...visible.flatMap((p) => [p.pmId, p.productionLeadId, p.leadEditorId]),
      ...[...deliverables.values()].flat().map((d) => d.editorId),
    ]);

    const q = args.search?.trim().toLowerCase();
    const rows = visible
      .map((p) => {
        const ds = deliverables.get(p._id) ?? [];
        const live = ds.filter((d) => d.stage !== "cancelled");
        const editors = [...new Set(live.map((d) => d.editorId).filter(Boolean))] as Id<"users">[];
        return {
          _id: p._id,
          code: p.code,
          title: p.title,
          stage: p.stage,
          priority: p.priority,
          clientName: clients.get(p.clientId)?.name ?? "—",
          dueAt: p.dueAt,
          pmName: name(p.pmId),
          leadEditorName: name(p.leadEditorId),
          editorNames: editors.map((e) => name(e) ?? "—"),
          deliverablesDone: live.filter((d) => d.stage === "completed").length,
          deliverablesTotal: live.length,
          awaitingAssets: live.filter((d) => !d.assetsReceived && d.stage !== "completed").length,
          revisionRound: p.revisionRound,
          risks: riskReasons(p, timing.staleDays),
          mine:
            p.pmId === me ||
            p.productionLeadId === me ||
            p.leadEditorId === me ||
            ds.some((d) => d.editorId === me),
        };
      })
      .filter(
        (r) =>
          (args.includeCompleted || r.stage !== "completed") &&
          (!args.mine || r.mine) &&
          (!q || [r.code, r.title, r.clientName].some((x) => x.toLowerCase().includes(q))),
      );

    // Open deliverables per editor across visible projects.
    const load = new Map<string, { editorId: Id<"users"> | null; name: string; open: number; overdue: number; awaitingAssets: number }>();
    const today = utcDay(Date.now());
    for (const ds of deliverables.values()) {
      for (const d of ds) {
        if (d.stage === "completed" || d.stage === "cancelled") continue;
        const key = d.editorId ?? "unassigned";
        const row = load.get(key) ?? {
          editorId: d.editorId ?? null,
          name: d.editorId ? (name(d.editorId) ?? "—") : "Unassigned",
          open: 0,
          overdue: 0,
          awaitingAssets: 0,
        };
        row.open++;
        if (d.dueAt && d.dueAt < today) row.overdue++;
        if (!d.assetsReceived) row.awaitingAssets++;
        load.set(key, row);
      }
    }

    return {
      rows,
      workload: [...load.values()].sort((a, b) => b.open - a.open),
      kpis: {
        active: visible.filter((p) => p.stage !== "completed").length,
        atRisk: visible.filter((p) => riskReasons(p, timing.staleDays).length).length,
        waitingAssets: visible.filter((p) => p.stage === "waiting_assets").length,
        inReview: visible.filter((p) => p.stage === "client_review").length,
        dueThisWeek: visible.filter(
          (p) => p.stage !== "completed" && p.dueAt && p.dueAt >= today && p.dueAt < today + 7 * DAY_MS,
        ).length,
      },
      canManage: canManageProjects(ctx.viewer) && ctx.viewer.can("projects.write"),
    };
  },
});

// Contracts a manager may attach a new project to.
export const contractOptions = authedQuery({
  args: {},
  handler: async (ctx) => {
    ctx.viewer.require("projects.read");
    if (!canManageProjects(ctx.viewer)) return [];
    const scope = await profileScope(ctx, ctx.viewer.user);
    const contracts = (await ctx.db.query("contracts").collect()).filter((k) => k.status !== "ended");
    const out = [];
    for (const k of contracts) {
      const c = await ctx.db.get(k.clientId);
      if (!c) continue;
      if (scope !== "all" && !scope.has(c.profileId) && c.pmId !== ctx.viewer.user._id) continue;
      out.push({ contractId: k._id, label: `${c.name} — ${k.code} ${k.title}`, pmId: c.pmId, deadlineAt: k.deadlineAt });
    }
    return out.sort((a, b) => a.label.localeCompare(b.label));
  },
});

// ── Project details (PAGE-PROJECT-DETAIL-01) ───────────────────────────────

export const get = authedQuery({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const timing = await loadTiming(ctx);
    const project = await loadProject(ctx, ctx.viewer, projectId);
    const client = await ctx.db.get(project.clientId);
    const contract = await ctx.db.get(project.contractId);
    const deliverables = await ctx.db
      .query("deliverables")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .collect();
    const milestones = (
      await ctx.db.query("milestones").withIndex("by_contract", (q) => q.eq("contractId", project.contractId)).collect()
    ).filter((m) => m.projectId === projectId || !m.projectId);
    const activity = await ctx.db
      .query("auditEvents")
      .withIndex("by_entity", (q) => q.eq("entityType", "project").eq("entityId", projectId))
      .order("desc")
      .take(50);
    const name = await userNames(ctx, [
      project.pmId,
      project.productionLeadId,
      project.leadEditorId,
      ...deliverables.map((d) => d.editorId),
    ]);
    // Billing and client contact are for client-facing roles only.
    const seesMoney = ctx.viewer.can("clients.read");
    const me = ctx.viewer.user._id;
    const manager = canManageProjects(ctx.viewer) && ctx.viewer.can("projects.write");
    return {
      project,
      risks: riskReasons(project, timing.staleDays),
      client: client
        ? { _id: client._id, code: client.code, name: client.name, contact: seesMoney ? client.contact : undefined }
        : null,
      contract: contract
        ? {
            _id: contract._id,
            code: contract.code,
            title: contract.title,
            billing: contract.billing,
            engagement: contract.engagement,
            status: contract.status,
            agreedValueCents: seesMoney ? contract.agreedValueCents : undefined,
            hourlyRateCents: seesMoney ? contract.hourlyRateCents : undefined,
          }
        : null,
      team: {
        pmName: name(project.pmId),
        productionLeadName: name(project.productionLeadId),
        leadEditorName: name(project.leadEditorId),
      },
      deliverables: deliverables.map((d) => ({
        ...d,
        editorName: name(d.editorId),
        canUpdate: manager || d.editorId === me,
      })),
      milestones: milestones.map((m) => ({
        _id: m._id,
        code: m.code,
        title: m.title,
        readiness: m.readiness,
        pmTargetSubmitAt: m.pmTargetSubmitAt,
        cancelledAt: m.cancelledAt,
        amountCents: seesMoney ? m.amountCents : undefined,
        ...milestoneForecast(m, Date.now(), timing),
      })),
      activity,
      canManage: manager,
      seesMoney,
    };
  },
});

// ── Project writes ──────────────────────────────────────────────────────────

const projectInput = {
  title: v.string(),
  scope: v.optional(v.string()),
  priority: v.union(v.literal("normal"), v.literal("high"), v.literal("urgent")),
  pmId: v.optional(v.id("users")),
  productionLeadId: v.optional(v.id("users")),
  leadEditorId: v.optional(v.id("users")),
  startAt: v.optional(v.number()),
  dueAt: v.optional(v.number()),
  trelloUrl: v.optional(v.string()),
  driveUrl: v.optional(v.string()),
  footageUrl: v.optional(v.string()),
  revisionsIncluded: v.optional(v.number()),
};

async function cleanProject(
  ctx: QueryCtx,
  a: {
    title: string;
    scope?: string;
    priority: Doc<"projects">["priority"];
    pmId?: Id<"users">;
    productionLeadId?: Id<"users">;
    leadEditorId?: Id<"users">;
    startAt?: number;
    dueAt?: number;
    trelloUrl?: string;
    driveUrl?: string;
    footageUrl?: string;
    revisionsIncluded?: number;
  },
) {
  const title = a.title.trim();
  if (!title) fail("Enter the project title.");
  for (const url of [a.trelloUrl, a.driveUrl, a.footageUrl]) validateUrl(url);
  if (a.startAt && a.dueAt && a.dueAt < a.startAt) fail("The due date can't be before the start date.");
  if (a.revisionsIncluded !== undefined && (!Number.isInteger(a.revisionsIncluded) || a.revisionsIncluded < 0)) {
    fail("Included revisions must be a whole number.");
  }
  await assertAssignable(ctx, a.pmId, ["pm"], "PM");
  await assertAssignable(ctx, a.productionLeadId, ["production_lead"], "Production Lead");
  await assertAssignable(ctx, a.leadEditorId, ["editor", "production_lead"], "editor");
  return {
    ...a,
    title,
    scope: a.scope?.trim() || undefined,
    trelloUrl: a.trelloUrl?.trim() || undefined,
    driveUrl: a.driveUrl?.trim() || undefined,
    footageUrl: a.footageUrl?.trim() || undefined,
  };
}

export const create = authedMutation({
  args: { contractId: v.id("contracts"), ...projectInput },
  handler: async (ctx, { contractId, ...input }) => {
    requireManager(ctx.viewer);
    const { contract, client } = await loadContract(ctx, ctx.viewer, contractId);
    if (contract.status === "ended") fail("This contract has ended. Add a new contract first.");
    const fields = await cleanProject(ctx, input);
    const code = await nextCode(ctx, "PRJ", { yearly: true });
    const now = Date.now();
    const projectId = await ctx.db.insert("projects", {
      ...fields,
      code,
      clientId: client._id,
      contractId,
      profileId: client.profileId,
      pmId: fields.pmId ?? client.pmId ?? (ctx.viewer.hasRole("pm") ? ctx.viewer.user._id : undefined),
      stage: "pm_handoff",
      revisionRound: 0,
      forecastUpdatedAt: now,
      createdBy: ctx.viewer.user._id,
    });
    if (contract.status === "initial_planning") await ctx.db.patch(contractId, { status: "active" });
    await audit(ctx, ctx.viewer.user, {
      action: "project.created",
      entityType: "project",
      entityId: projectId,
      entityCode: code,
      clientId: client._id,
      summary: `${code} "${fields.title}" created under ${contract.code}`,
    });
    return { projectId, code };
  },
});

export const update = authedMutation({
  args: { projectId: v.id("projects"), ...projectInput, stage: projectStageValidator, blocker: v.optional(v.string()) },
  handler: async (ctx, { projectId, stage, blocker, ...input }) => {
    requireManager(ctx.viewer);
    const project = await loadProject(ctx, ctx.viewer, projectId);
    const fields = await cleanProject(ctx, input);
    const patch = { ...fields, stage, blocker: blocker?.trim() || undefined, forecastUpdatedAt: Date.now() };
    await ctx.db.patch(projectId, patch);
    const keys = Object.keys(patch).filter((k) => k !== "forecastUpdatedAt") as (keyof typeof patch & keyof Doc<"projects">)[];
    const changed = keys.filter((k) => JSON.stringify(project[k] ?? null) !== JSON.stringify(patch[k] ?? null));
    await audit(ctx, ctx.viewer.user, {
      action: "project.updated",
      entityType: "project",
      entityId: projectId,
      entityCode: project.code,
      clientId: project.clientId,
      summary: changed.length ? `${project.code}: updated ${changed.join(", ")}` : `${project.code}: plan confirmed`,
      before: Object.fromEntries(changed.map((k) => [k, project[k]])),
      after: Object.fromEntries(changed.map((k) => [k, patch[k]])),
    });
    return null;
  },
});

export const setStage = authedMutation({
  args: { projectId: v.id("projects"), stage: projectStageValidator },
  handler: async (ctx, { projectId, stage }) => {
    requireManager(ctx.viewer);
    const project = await loadProject(ctx, ctx.viewer, projectId);
    if (project.stage === stage) return null;
    await ctx.db.patch(projectId, { stage, forecastUpdatedAt: Date.now() });
    await audit(ctx, ctx.viewer.user, {
      action: "project.stage_changed",
      entityType: "project",
      entityId: projectId,
      entityCode: project.code,
      clientId: project.clientId,
      summary: `${project.code}: ${project.stage} → ${stage}`,
      before: { stage: project.stage },
      after: { stage },
    });
    return null;
  },
});

// Client feedback; optionally opens the next revision round.
export const recordFeedback = authedMutation({
  args: { projectId: v.id("projects"), feedback: v.string(), startRevision: v.boolean() },
  handler: async (ctx, { projectId, feedback, startRevision }) => {
    requireManager(ctx.viewer);
    const project = await loadProject(ctx, ctx.viewer, projectId);
    const text = feedback.trim();
    if (!text) fail("Enter the client's feedback.");
    const now = Date.now();
    const revisionRound = startRevision ? project.revisionRound + 1 : project.revisionRound;
    await ctx.db.patch(projectId, {
      latestFeedback: text,
      feedbackAt: now,
      revisionRound,
      stage: startRevision ? "revisions" : project.stage,
      forecastUpdatedAt: now,
    });
    const beyond = project.revisionsIncluded !== undefined && revisionRound > project.revisionsIncluded;
    await audit(ctx, ctx.viewer.user, {
      action: "project.feedback",
      entityType: "project",
      entityId: projectId,
      entityCode: project.code,
      clientId: project.clientId,
      summary: startRevision
        ? `${project.code}: revision round ${revisionRound}${beyond ? " (beyond included revisions)" : ""}`
        : `${project.code}: client feedback recorded`,
      after: { feedback: text },
    });
    return { revisionRound, beyondIncluded: beyond };
  },
});

// ── Deliverables ────────────────────────────────────────────────────────────

const deliverableInput = {
  title: v.string(),
  spec: v.optional(v.string()),
  editorId: v.optional(v.id("users")),
  dueAt: v.optional(v.number()),
  milestoneId: v.optional(v.id("milestones")),
  assetsReceived: v.boolean(),
};

async function checkDeliverable(
  ctx: QueryCtx,
  project: Doc<"projects">,
  a: { title: string; editorId?: Id<"users">; milestoneId?: Id<"milestones"> },
) {
  if (!a.title.trim()) fail("Enter the deliverable title.");
  await assertAssignable(ctx, a.editorId, ["editor", "production_lead"], "editor");
  if (a.milestoneId) {
    const m = await ctx.db.get(a.milestoneId);
    if (!m || m.contractId !== project.contractId) fail("That milestone belongs to a different contract.");
  }
}

export const addDeliverable = authedMutation({
  args: { projectId: v.id("projects"), ...deliverableInput },
  handler: async (ctx, { projectId, ...input }) => {
    requireManager(ctx.viewer);
    const project = await loadProject(ctx, ctx.viewer, projectId);
    await checkDeliverable(ctx, project, input);
    const existing = await ctx.db.query("deliverables").withIndex("by_project", (q) => q.eq("projectId", projectId)).collect();
    const id = await ctx.db.insert("deliverables", {
      projectId,
      title: input.title.trim(),
      spec: input.spec?.trim() || undefined,
      editorId: input.editorId,
      dueAt: input.dueAt,
      milestoneId: input.milestoneId,
      assetsReceived: input.assetsReceived,
      stage: input.assetsReceived ? "ready" : "awaiting_assets",
      position: existing.length,
    });
    await audit(ctx, ctx.viewer.user, {
      action: "deliverable.created",
      entityType: "project",
      entityId: projectId,
      entityCode: project.code,
      clientId: project.clientId,
      summary: `${project.code}: deliverable "${input.title.trim()}" added`,
    });
    return id;
  },
});

export const updateDeliverable = authedMutation({
  args: { deliverableId: v.id("deliverables"), ...deliverableInput, stage: deliverableStageValidator },
  handler: async (ctx, { deliverableId, ...input }) => {
    requireManager(ctx.viewer);
    const d = await ctx.db.get(deliverableId);
    if (!d) fail("Deliverable not found.");
    const project = await loadProject(ctx, ctx.viewer, d.projectId);
    await checkDeliverable(ctx, project, input);
    const patch = {
      title: input.title.trim(),
      spec: input.spec?.trim() || undefined,
      editorId: input.editorId,
      dueAt: input.dueAt,
      milestoneId: input.milestoneId,
      assetsReceived: input.assetsReceived,
      stage: input.stage,
    };
    await ctx.db.patch(deliverableId, patch);
    const changed = (Object.keys(patch) as (keyof typeof patch)[]).filter((k) => (d[k] ?? null) !== (patch[k] ?? null));
    if (changed.length) {
      await audit(ctx, ctx.viewer.user, {
        action: "deliverable.updated",
        entityType: "project",
        entityId: project._id,
        entityCode: project.code,
        clientId: project.clientId,
        summary: `${project.code}: "${patch.title}" updated ${changed.join(", ")}`,
        before: Object.fromEntries(changed.map((k) => [k, d[k]])),
        after: Object.fromEntries(changed.map((k) => [k, patch[k]])),
      });
    }
    return null;
  },
});

// Editors may move their own deliverables through production and tick assets.
export const setDeliverableProgress = authedMutation({
  args: {
    deliverableId: v.id("deliverables"),
    stage: v.optional(deliverableStageValidator),
    assetsReceived: v.optional(v.boolean()),
  },
  handler: async (ctx, { deliverableId, stage, assetsReceived }) => {
    ctx.viewer.require("projects.write");
    const d = await ctx.db.get(deliverableId);
    if (!d) fail("Deliverable not found.");
    const project = await loadProject(ctx, ctx.viewer, d.projectId);
    const manager = canManageProjects(ctx.viewer);
    if (!manager && d.editorId !== ctx.viewer.user._id) fail("You can only update deliverables assigned to you.");
    if (!manager && stage === "cancelled") fail("Only a PM or the Production Lead can cancel a deliverable.");
    const patch: Partial<Doc<"deliverables">> = {};
    if (stage !== undefined && stage !== d.stage) patch.stage = stage;
    if (assetsReceived !== undefined && assetsReceived !== d.assetsReceived) {
      patch.assetsReceived = assetsReceived;
      if (assetsReceived && d.stage === "awaiting_assets" && !patch.stage) patch.stage = "ready";
    }
    if (!Object.keys(patch).length) return null;
    await ctx.db.patch(deliverableId, patch);
    await audit(ctx, ctx.viewer.user, {
      action: "deliverable.progress",
      entityType: "project",
      entityId: project._id,
      entityCode: project.code,
      clientId: project.clientId,
      summary: `${project.code}: "${d.title}" ${Object.entries(patch)
        .map(([k, val]) => `${k} → ${val}`)
        .join(", ")}`,
      before: { stage: d.stage, assetsReceived: d.assetsReceived },
      after: patch,
    });
    return null;
  },
});
