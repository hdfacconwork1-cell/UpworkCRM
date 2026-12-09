import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import {
  assertValidPin,
  hashPin,
  randomHex,
  safeEqual,
  sha256,
} from "./lib/crypto";
import {
  audit,
  fail,
  nextCode,
  publicUser,
  SESSION_TTL_MS,
  userFromSession,
} from "./lib/core";
import { capabilitiesFor } from "./lib/permissions";

const MAX_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;

async function createSession(ctx: MutationCtx, userId: Id<"users">, device?: string) {
  const token = randomHex(32);
  await ctx.db.insert("sessions", {
    userId,
    tokenHash: await sha256(token),
    expiresAt: Date.now() + SESSION_TTL_MS,
    device: device?.trim().slice(0, 60) || undefined,
  });
  return token;
}

// Is this a brand-new install with no users yet?
export const setupState = query({
  args: {},
  handler: async (ctx) => {
    const anyUser = await ctx.db.query("users").first();
    return { needsSetup: anyUser === null };
  },
});

// The sign-in picker: active users who have a PIN. No secrets returned.
async function roster(ctx: QueryCtx) {
  const users = await ctx.db
    .query("users")
    .withIndex("by_status", (q) => q.eq("status", "active"))
    .collect();
  return users
    .filter((u) => u.pinHash)
    .map((u) => ({ _id: u._id, name: u.name, title: u.title, roles: u.roles }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export const loginRoster = query({
  args: {},
  handler: async (ctx) => roster(ctx),
});

// Everything the signed-out screen needs, in one round trip.
export const signInScreen = query({
  args: {},
  handler: async (ctx) => {
    const anyUser = await ctx.db.query("users").first();
    return { needsSetup: anyUser === null, roster: anyUser === null ? [] : await roster(ctx) };
  },
});

// First run only: create the Owner. Refuses once any user exists.
export const setupOwner = mutation({
  args: { name: v.string(), pin: v.string() },
  handler: async (ctx, { name, pin }) => {
    if (await ctx.db.query("users").first()) {
      fail("Setup has already been completed.");
    }
    const trimmed = name.trim();
    if (!trimmed) fail("Enter a name.");
    assertValidPin(pin);
    const salt = randomHex(16);
    const userId = await ctx.db.insert("users", {
      code: await nextCode(ctx, "USR"),
      name: trimmed,
      title: "Agency Owner",
      roles: ["owner"],
      status: "active",
      pinSalt: salt,
      pinHash: await hashPin(pin, salt),
      failedPinAttempts: 0,
    });
    const user = (await ctx.db.get(userId))!;
    const token = await createSession(ctx, userId);
    await audit(ctx, user, {
      action: "setup.owner_created",
      entityType: "user",
      entityId: userId,
      entityCode: user.code,
      summary: `Initial setup: ${trimmed} created as Owner`,
    });
    return { token };
  },
});

// Returns a result object instead of throwing on a wrong PIN, so the failed
// attempt counter is saved (a thrown error would roll the mutation back).
export const signIn = mutation({
  args: { userId: v.id("users"), pin: v.string(), device: v.optional(v.string()) },
  handler: async (ctx, { userId, pin, device }) => {
    const user = await ctx.db.get(userId);
    if (!user || user.status !== "active" || !user.pinHash || !user.pinSalt) {
      return { ok: false as const, error: "This user can't sign in." };
    }
    const now = Date.now();
    if (user.lockedUntil && user.lockedUntil > now) {
      const minutes = Math.ceil((user.lockedUntil - now) / 60000);
      return {
        ok: false as const,
        error: `Too many wrong PINs. Try again in ${minutes} min.`,
      };
    }

    const attempt = await hashPin(pin, user.pinSalt);
    if (!safeEqual(attempt, user.pinHash)) {
      const failed = user.failedPinAttempts + 1;
      const locked = failed >= MAX_ATTEMPTS;
      await ctx.db.patch(userId, {
        failedPinAttempts: locked ? 0 : failed,
        lockedUntil: locked ? now + LOCK_MS : undefined,
      });
      await audit(ctx, null, {
        action: locked ? "auth.locked" : "auth.failed_pin",
        entityType: "user",
        entityId: userId,
        entityCode: user.code,
        summary: locked
          ? `${user.name} locked for 15 min after ${MAX_ATTEMPTS} wrong PINs`
          : `Wrong PIN for ${user.name}`,
      });
      return {
        ok: false as const,
        error: locked
          ? "Too many wrong PINs. Locked for 15 minutes."
          : `Wrong PIN. ${MAX_ATTEMPTS - failed} attempt(s) left.`,
      };
    }

    const token = await createSession(ctx, userId, device);
    await ctx.db.patch(userId, {
      failedPinAttempts: 0,
      lockedUntil: undefined,
      lastLoginAt: now,
    });
    await audit(ctx, user, {
      action: "auth.signed_in",
      entityType: "user",
      entityId: userId,
      entityCode: user.code,
      summary: `${user.name} signed in${device ? ` (${device.slice(0, 60)})` : ""}`,
    });
    return { ok: true as const, token };
  },
});

export const signOut = mutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const found = await userFromSession(ctx, sessionToken);
    if (found) await ctx.db.patch(found.session._id, { revokedAt: Date.now(), revokedReason: "Signed out" });
    return null;
  },
});

// The signed-in user, or null. Never throws, so the app can show sign-in.
export const me = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, { sessionToken }) => {
    const found = await userFromSession(ctx, sessionToken);
    if (!found) return null;
    return {
      ...publicUser(found.user),
      capabilities: [...capabilitiesFor(found.user.roles)],
      sessionExpiresAt: found.session.expiresAt,
    };
  },
});
