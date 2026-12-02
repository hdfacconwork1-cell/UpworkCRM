import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { assertValidPin, hashPin, randomHex } from "./lib/crypto";
import { audit, fail, nextCode, publicUser } from "./lib/core";
import { authedMutation, authedQuery } from "./lib/functions";
import { roleValidator, userStatusValidator } from "./schema";

export const list = authedQuery({
  args: {},
  handler: async (ctx) => {
    // Everyone can see the team directory (names are needed in pickers);
    // only team managers see emails and sign-in details.
    const users = await ctx.db.query("users").collect();
    const full = ctx.viewer.can("team.manage");
    return users
      .map((u) => {
        const pub = publicUser(u);
        if (full) return pub;
        return {
          _id: pub._id,
          code: pub.code,
          name: pub.name,
          title: pub.title,
          roles: pub.roles,
          status: pub.status,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

async function activeOwnerCount(ctx: MutationCtx, excluding?: Id<"users">) {
  const active = await ctx.db
    .query("users")
    .withIndex("by_status", (q) => q.eq("status", "active"))
    .collect();
  return active.filter((u) => u._id !== excluding && u.roles.includes("owner"))
    .length;
}

async function revokeAllSessions(ctx: MutationCtx, userId: Id<"users">) {
  const sessions = await ctx.db
    .query("sessions")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  const now = Date.now();
  for (const s of sessions) {
    if (!s.revokedAt) await ctx.db.patch(s._id, { revokedAt: now });
  }
}

function snapshot(u: Doc<"users">) {
  return {
    name: u.name,
    email: u.email,
    title: u.title,
    roles: u.roles,
    status: u.status,
  };
}

export const create = authedMutation({
  args: {
    name: v.string(),
    email: v.optional(v.string()),
    title: v.optional(v.string()),
    roles: v.array(roleValidator),
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("team.manage");
    const name = args.name.trim();
    if (!name) fail("Enter a name.");
    if (args.roles.length === 0) fail("Choose at least one role.");
    if (args.roles.includes("owner") && !ctx.viewer.hasRole("owner")) {
      fail("Only an Owner can grant the Owner role.");
    }
    const code = await nextCode(ctx, "USR");
    const userId = await ctx.db.insert("users", {
      code,
      name,
      email: args.email?.trim() || undefined,
      title: args.title?.trim() || undefined,
      roles: args.roles,
      status: "active",
      failedPinAttempts: 0,
    });
    const created = (await ctx.db.get(userId))!;
    await audit(ctx, ctx.viewer.user, {
      action: "user.created",
      entityType: "user",
      entityId: userId,
      entityCode: code,
      summary: `Added ${name} (${args.roles.join(", ")})`,
      after: snapshot(created),
    });
    return userId;
  },
});

export const update = authedMutation({
  args: {
    userId: v.id("users"),
    name: v.string(),
    email: v.optional(v.string()),
    title: v.optional(v.string()),
    roles: v.array(roleValidator),
    status: userStatusValidator,
  },
  handler: async (ctx, args) => {
    ctx.viewer.require("team.manage");
    const user = await ctx.db.get(args.userId);
    if (!user) fail("User not found.");
    const name = args.name.trim();
    if (!name) fail("Enter a name.");
    if (args.roles.length === 0) fail("Choose at least one role.");

    const ownerChanged =
      user.roles.includes("owner") !== args.roles.includes("owner");
    if (ownerChanged && !ctx.viewer.hasRole("owner")) {
      fail("Only an Owner can grant or remove the Owner role.");
    }
    const stillActiveOwner =
      args.status === "active" && args.roles.includes("owner");
    if (
      user.roles.includes("owner") &&
      !stillActiveOwner &&
      (await activeOwnerCount(ctx, user._id)) === 0
    ) {
      fail("There must always be at least one active Owner.");
    }

    const before = snapshot(user);
    await ctx.db.patch(user._id, {
      name,
      email: args.email?.trim() || undefined,
      title: args.title?.trim() || undefined,
      roles: args.roles,
      status: args.status,
    });
    // Suspension or deactivation ends every open session immediately.
    if (args.status !== "active") await revokeAllSessions(ctx, user._id);

    const after = snapshot((await ctx.db.get(user._id))!);
    await audit(ctx, ctx.viewer.user, {
      action: args.status !== user.status ? `user.${args.status}` : "user.updated",
      entityType: "user",
      entityId: user._id,
      entityCode: user.code,
      summary:
        args.status !== user.status
          ? `${name}: status ${user.status} → ${args.status}`
          : `Updated ${name}`,
      before,
      after,
    });
    return null;
  },
});

export const setPin = authedMutation({
  args: { userId: v.id("users"), pin: v.string() },
  handler: async (ctx, { userId, pin }) => {
    const self = userId === ctx.viewer.user._id;
    if (!self) ctx.viewer.require("team.manage");
    const user = await ctx.db.get(userId);
    if (!user) fail("User not found.");
    if (user.roles.includes("owner") && !self && !ctx.viewer.hasRole("owner")) {
      fail("Only an Owner can reset another Owner's PIN.");
    }
    assertValidPin(pin);
    const salt = randomHex(16);
    await ctx.db.patch(userId, {
      pinSalt: salt,
      pinHash: await hashPin(pin, salt),
      failedPinAttempts: 0,
      lockedUntil: undefined,
    });
    // A PIN reset signs the person out everywhere else.
    if (!self) await revokeAllSessions(ctx, userId);
    await audit(ctx, ctx.viewer.user, {
      action: "user.pin_set",
      entityType: "user",
      entityId: userId,
      entityCode: user.code,
      summary: self ? `${user.name} changed their PIN` : `PIN set for ${user.name}`,
    });
    return null;
  },
});
