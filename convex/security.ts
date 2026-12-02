import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { audit, fail, revokeAllSessions } from "./lib/core";
import { DAY_MS } from "./lib/timing";
import { authedMutation, authedQuery } from "./lib/functions";

// PAGE-ACCOUNT-SECURITY-01 and access monitoring.

const SIGN_IN_ACTIONS = new Set(["auth.signed_in", "auth.failed_pin", "auth.locked", "user.pin_set", "account.signed_out_everywhere", "account.session_revoked"]);

function sessionRow(s: Doc<"sessions">, currentId: string, now: number) {
  return {
    _id: s._id,
    startedAt: s._creationTime,
    expiresAt: s.expiresAt,
    device: s.device,
    current: s._id === currentId,
    state: s.revokedAt ? ("revoked" as const) : s.expiresAt < now ? ("expired" as const) : ("active" as const),
    endedAt: s.revokedAt ?? (s.expiresAt < now ? s.expiresAt : undefined),
    revokedReason: s.revokedReason,
  };
}

async function sessionsOf(ctx: QueryCtx, userId: Doc<"users">["_id"]) {
  return (await ctx.db.query("sessions").withIndex("by_user", (q) => q.eq("userId", userId)).collect()).sort((a, b) => b._creationTime - a._creationTime);
}

async function signInEvents(ctx: QueryCtx, userId: string, limit: number) {
  const events = await ctx.db
    .query("auditEvents")
    .withIndex("by_entity", (q) => q.eq("entityType", "user").eq("entityId", userId))
    .order("desc")
    .take(200);
  return events
    .filter((e) => SIGN_IN_ACTIONS.has(e.action))
    .slice(0, limit)
    .map((e) => ({ _id: e._id, at: e.at, action: e.action, summary: e.summary, actorName: e.actorName }));
}

export const myAccount = authedQuery({
  args: {},
  handler: async (ctx) => {
    const me = ctx.viewer.user;
    const now = Date.now();
    const sessions = await sessionsOf(ctx, me._id);
    return {
      sessions: sessions.slice(0, 25).map((s) => sessionRow(s, ctx.session._id, now)),
      activeCount: sessions.filter((s) => !s.revokedAt && s.expiresAt >= now).length,
      history: await signInEvents(ctx, me._id, 30),
    };
  },
});

export const updateMyProfile = authedMutation({
  args: { name: v.string(), title: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const me = ctx.viewer.user;
    const name = args.name.trim();
    if (!name) fail("Enter a display name.");
    if (name.length > 60) fail("Keep your name under 60 characters.");
    const title = args.title?.trim() || undefined;
    if (title && title.length > 80) fail("Keep your title under 80 characters.");
    const before = { name: me.name, title: me.title };
    const after = { name, title };
    if (before.name === after.name && before.title === after.title) return null;
    await ctx.db.patch(me._id, after);
    await audit(ctx, me, {
      action: "user.updated",
      entityType: "user",
      entityId: me._id,
      entityCode: me.code,
      summary: `${name} updated their display name or title`,
      before,
      after,
    });
    return null;
  },
});

export const revokeSession = authedMutation({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, { sessionId }) => {
    const me = ctx.viewer.user;
    const s = await ctx.db.get(sessionId);
    // Same message whether it doesn't exist or isn't yours.
    if (!s || s.userId !== me._id) fail("Session not found.");
    if (s.revokedAt) return null;
    await ctx.db.patch(sessionId, { revokedAt: Date.now(), revokedReason: "Ended from My Account" });
    await audit(ctx, me, {
      action: "account.session_revoked",
      entityType: "user",
      entityId: me._id,
      entityCode: me.code,
      summary: `${me.name} ended a session${s.device ? ` (${s.device})` : ""}`,
    });
    return null;
  },
});

export const signOutEverywhere = authedMutation({
  args: { keepCurrent: v.boolean() },
  handler: async (ctx, { keepCurrent }) => {
    const me = ctx.viewer.user;
    const count = await revokeAllSessions(ctx, me._id, "Log out all sessions", keepCurrent ? ctx.session._id : undefined);
    await audit(ctx, me, {
      action: "account.signed_out_everywhere",
      entityType: "user",
      entityId: me._id,
      entityCode: me.code,
      summary: `${me.name} logged out ${count} session(s)${keepCurrent ? ", kept this one" : ""}`,
    });
    return count;
  },
});

// Called by the app when the server refuses an action or a page is blocked by
// role. The actor comes from the session, so it can't be forged; only the
// label is client-supplied (trimmed). Throttled: one entry per label per minute.
export const reportDenied = authedMutation({
  args: { where: v.string() },
  handler: async (ctx, { where }) => {
    const me = ctx.viewer.user;
    const label = where.replace(/[^\w ./:#-]/g, "").slice(0, 100) || "unknown";
    const recent = await ctx.db
      .query("auditEvents")
      .withIndex("by_actor", (q) => q.eq("actorId", me._id).gte("at", Date.now() - 60_000))
      .collect();
    if (recent.some((e) => e.action === "security.denied" && e.entityId === label)) return null;
    await audit(ctx, me, {
      action: "security.denied",
      entityType: "access",
      entityId: label,
      entityCode: label.slice(0, 40),
      summary: `${me.name} was refused: ${label}`,
    });
    return null;
  },
});

// Users page: per-user access audit for team managers.
export const userAccess = authedQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    ctx.viewer.require("team.manage");
    const user = await ctx.db.get(userId);
    if (!user) fail("User not found.");
    const now = Date.now();
    const sessions = await sessionsOf(ctx, userId);
    const denied = await ctx.db
      .query("auditEvents")
      .withIndex("by_actor", (q) => q.eq("actorId", userId).gte("at", now - 30 * DAY_MS))
      .order("desc")
      .collect();
    return {
      lastLoginAt: user.lastLoginAt,
      failedPinAttempts: user.failedPinAttempts,
      lockedUntil: user.lockedUntil && user.lockedUntil > now ? user.lockedUntil : undefined,
      activeSessions: sessions.filter((s) => !s.revokedAt && s.expiresAt >= now).map((s) => sessionRow(s, "", now)),
      history: await signInEvents(ctx, userId, 15),
      denied: denied.filter((e) => e.action === "security.denied").slice(0, 15).map((e) => ({ _id: e._id, at: e.at, where: e.entityId })),
    };
  },
});

// Admin: end every session a user has (e.g. lost laptop).
export const revokeUserSessions = authedMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, { userId }) => {
    ctx.viewer.require("team.manage");
    const user = await ctx.db.get(userId);
    if (!user) fail("User not found.");
    if (user.roles.includes("owner") && !ctx.viewer.hasRole("owner")) fail("Only an Owner can sign out another Owner.");
    const count = await revokeAllSessions(ctx, userId, `Ended by ${ctx.viewer.user.name}`, userId === ctx.viewer.user._id ? ctx.session._id : undefined);
    await audit(ctx, ctx.viewer.user, {
      action: "user.sessions_revoked",
      entityType: "user",
      entityId: userId,
      entityCode: user.code,
      summary: `${ctx.viewer.user.name} ended ${count} session(s) for ${user.name}`,
    });
    return count;
  },
});
