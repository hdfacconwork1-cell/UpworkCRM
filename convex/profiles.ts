import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { audit, fail, nextCode, profileScope } from "./lib/core";
import { authedMutation, authedQuery } from "./lib/functions";
import { assignmentKindValidator } from "./schema";

const KIND_LABEL = { bidder: "Bidder", pm: "PM", backup: "Backup" } as const;

function isCurrent(a: Doc<"profileAssignments">, now: number) {
  return a.startAt <= now && (!a.endAt || a.endAt > now);
}

async function nameOf(ctx: QueryCtx, id: Id<"users"> | undefined) {
  if (!id) return null;
  const u = await ctx.db.get(id);
  return u ? { _id: u._id, name: u.name } : null;
}

export const list = authedQuery({
  args: {},
  handler: async (ctx) => {
    const scope = await profileScope(ctx, ctx.viewer.user);
    const now = Date.now();
    const profiles = (await ctx.db.query("upworkProfiles").collect()).filter(
      (p) => scope === "all" || scope.has(p._id),
    );
    const rows = [];
    for (const p of profiles) {
      const assignments = await ctx.db
        .query("profileAssignments")
        .withIndex("by_profile", (q) => q.eq("profileId", p._id))
        .collect();
      const current = assignments.filter((a) => isCurrent(a, now));
      const pick = (kind: keyof typeof KIND_LABEL) =>
        current.find((a) => a.kind === kind);
      const backup = pick("backup");
      rows.push({
        ...p,
        bidder: await nameOf(ctx, pick("bidder")?.userId),
        pm: await nameOf(ctx, pick("pm")?.userId),
        backup: backup
          ? { ...(await nameOf(ctx, backup.userId)), endAt: backup.endAt }
          : null,
        lastChangeAt: assignments.reduce(
          (max, a) => Math.max(max, a.startAt, a.endAt ?? 0),
          0,
        ),
      });
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const history = authedQuery({
  args: { profileId: v.optional(v.id("upworkProfiles")) },
  handler: async (ctx, { profileId }) => {
    const scope = await profileScope(ctx, ctx.viewer.user);
    const all = profileId
      ? await ctx.db
          .query("profileAssignments")
          .withIndex("by_profile", (q) => q.eq("profileId", profileId))
          .collect()
      : await ctx.db.query("profileAssignments").collect();
    const visible = all.filter((a) => scope === "all" || scope.has(a.profileId));
    const rows = [];
    for (const a of visible) {
      const profile = await ctx.db.get(a.profileId);
      rows.push({
        ...a,
        profileName: profile?.name ?? "—",
        user: await nameOf(ctx, a.userId),
        assignedByName: (await nameOf(ctx, a.assignedBy))?.name ?? "—",
      });
    }
    return rows.sort((a, b) => b.startAt - a.startAt);
  },
});

export const create = authedMutation({
  args: {
    name: v.string(),
    reportingLabel: v.optional(v.string()),
    niche: v.optional(v.string()),
    region: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("profiles.manage");
    const name = args.name.trim();
    if (!name) fail("Enter a profile name.");
    const existing = await ctx.db
      .query("upworkProfiles")
      .withIndex("by_name", (q) => q.eq("name", name))
      .first();
    if (existing) fail(`A profile named "${name}" already exists.`);
    const code = await nextCode(ctx, "PRF");
    const id = await ctx.db.insert("upworkProfiles", {
      code,
      name,
      reportingLabel: args.reportingLabel?.trim() || name,
      niche: args.niche?.trim() || undefined,
      region: args.region?.trim() || undefined,
      status: "active",
    });
    await audit(ctx, ctx.viewer.user, {
      action: "profile.created",
      entityType: "upworkProfile",
      entityId: id,
      entityCode: code,
      summary: `Added Upwork profile ${name}`,
    });
    return id;
  },
});

export const update = authedMutation({
  args: {
    profileId: v.id("upworkProfiles"),
    reportingLabel: v.string(),
    niche: v.optional(v.string()),
    region: v.optional(v.string()),
    status: v.union(v.literal("active"), v.literal("inactive")),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("profiles.manage");
    const p = await ctx.db.get(args.profileId);
    if (!p) fail("Profile not found.");
    const before = {
      reportingLabel: p.reportingLabel,
      niche: p.niche,
      region: p.region,
      status: p.status,
    };
    const after = {
      reportingLabel: args.reportingLabel.trim() || p.name,
      niche: args.niche?.trim() || undefined,
      region: args.region?.trim() || undefined,
      status: args.status,
    };
    await ctx.db.patch(p._id, after);
    await audit(ctx, ctx.viewer.user, {
      action: "profile.updated",
      entityType: "upworkProfile",
      entityId: p._id,
      entityCode: p.code,
      summary: `Updated profile ${p.name}`,
      before,
      after,
    });
    return null;
  },
});

// Ends the current assignment of this kind and starts a new one. Past
// assignments are never edited, so historical attribution stays intact.
export const assign = authedMutation({
  args: {
    profileId: v.id("upworkProfiles"),
    kind: assignmentKindValidator,
    userId: v.optional(v.id("users")), // omit to leave the role unassigned
    endAt: v.optional(v.number()), // required for backup (temporary access)
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("profiles.manage");
    const profile = await ctx.db.get(args.profileId);
    if (!profile) fail("Profile not found.");
    const now = Date.now();
    if (args.kind === "backup" && args.userId && !args.endAt) {
      fail("Backup access needs an end date.");
    }
    if (args.endAt && args.endAt <= now) fail("End date must be in the future.");

    let newUser: Doc<"users"> | null = null;
    if (args.userId) {
      newUser = await ctx.db.get(args.userId);
      if (!newUser || newUser.status !== "active") fail("Choose an active user.");
      const needed = args.kind === "pm" ? "pm" : "bidder";
      if (!newUser.roles.includes(needed) && !newUser.roles.includes("buh")) {
        fail(`${newUser.name} doesn't have the ${KIND_LABEL[args.kind]} role.`);
      }
    }

    const current = (
      await ctx.db
        .query("profileAssignments")
        .withIndex("by_profile", (q) => q.eq("profileId", profile._id))
        .collect()
    ).filter((a) => a.kind === args.kind && isCurrent(a, now));

    if (current.length === 1 && current[0].userId === args.userId && !args.endAt) {
      fail("That person is already assigned.");
    }
    const previousNames: string[] = [];
    for (const a of current) {
      await ctx.db.patch(a._id, { endAt: now });
      const u = await ctx.db.get(a.userId);
      if (u) previousNames.push(u.name);
    }
    if (newUser) {
      await ctx.db.insert("profileAssignments", {
        profileId: profile._id,
        userId: newUser._id,
        kind: args.kind,
        startAt: now,
        endAt: args.endAt,
        assignedBy: ctx.viewer.user._id,
        reason: args.reason?.trim() || undefined,
      });
    }
    const from = previousNames.join(", ") || "Unassigned";
    const to = newUser?.name ?? "Unassigned";
    await audit(ctx, ctx.viewer.user, {
      action: "profile.assignment_changed",
      entityType: "upworkProfile",
      entityId: profile._id,
      entityCode: profile.code,
      summary: `${profile.name} ${KIND_LABEL[args.kind]}: ${from} → ${to}`,
      before: { [args.kind]: from },
      after: { [args.kind]: to },
      reason: args.reason?.trim() || undefined,
    });
    return null;
  },
});
