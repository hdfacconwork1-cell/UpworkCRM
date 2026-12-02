import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const roleValidator = v.union(
  v.literal("owner"),
  v.literal("buh"),
  v.literal("admin"),
  v.literal("bidder"),
  v.literal("pm"),
  v.literal("production_lead"),
  v.literal("editor"),
  v.literal("finance"),
);

export const userStatusValidator = v.union(
  v.literal("active"),
  v.literal("suspended"),
  v.literal("inactive"),
);

export const assignmentKindValidator = v.union(
  v.literal("bidder"),
  v.literal("pm"),
  v.literal("backup"),
);

export default defineSchema({
  // Team members. A user signs in by picking their name and entering a PIN.
  users: defineTable({
    code: v.string(), // USR-0001
    name: v.string(),
    email: v.optional(v.string()),
    title: v.optional(v.string()),
    roles: v.array(roleValidator),
    status: userStatusValidator,
    pinHash: v.optional(v.string()),
    pinSalt: v.optional(v.string()),
    failedPinAttempts: v.number(),
    lockedUntil: v.optional(v.number()),
    lastLoginAt: v.optional(v.number()),
  })
    .index("by_status", ["status"])
    .index("by_code", ["code"]),

  sessions: defineTable({
    userId: v.id("users"),
    tokenHash: v.string(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_user", ["userId"]),

  // Sequence counters for human-readable IDs (BID-2026-0042 etc.). Never reused.
  counters: defineTable({
    key: v.string(),
    value: v.number(),
  }).index("by_key", ["key"]),

  upworkProfiles: defineTable({
    code: v.string(), // PRF-0001
    name: v.string(), // e.g. "Faizan"
    reportingLabel: v.string(), // e.g. "Faizan (Video)"
    niche: v.optional(v.string()),
    region: v.optional(v.string()),
    status: v.union(v.literal("active"), v.literal("inactive")),
  }).index("by_name", ["name"]),

  // Effective-dated: a new assignment closes the previous one instead of editing it,
  // so historical bid/sales attribution never changes.
  profileAssignments: defineTable({
    profileId: v.id("upworkProfiles"),
    userId: v.id("users"),
    kind: assignmentKindValidator,
    startAt: v.number(),
    endAt: v.optional(v.number()),
    assignedBy: v.id("users"),
    reason: v.optional(v.string()),
  })
    .index("by_profile", ["profileId", "startAt"])
    .index("by_user", ["userId"]),

  // Append-only. Never patched or deleted from the app.
  auditEvents: defineTable({
    at: v.number(),
    actorId: v.optional(v.id("users")),
    actorName: v.string(),
    action: v.string(),
    entityType: v.string(),
    entityId: v.string(),
    entityCode: v.optional(v.string()),
    summary: v.string(),
    before: v.optional(v.any()),
    after: v.optional(v.any()),
    reason: v.optional(v.string()),
  })
    .index("by_at", ["at"])
    .index("by_entity", ["entityType", "entityId", "at"]),
});
