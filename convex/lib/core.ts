import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { sha256 } from "./crypto";
import {
  AGENCY_WIDE_ROLES,
  capabilitiesFor,
  type Capability,
  type Role,
} from "./permissions";

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export function fail(message: string): never {
  throw new ConvexError(message);
}

// Returns the signed-in user for a session token, or null if the token is
// missing, expired, revoked, or belongs to a user who is no longer active.
export async function userFromSession(
  ctx: QueryCtx,
  sessionToken: string | null | undefined,
): Promise<{ user: Doc<"users">; session: Doc<"sessions"> } | null> {
  if (!sessionToken) return null;
  const tokenHash = await sha256(sessionToken);
  const session = await ctx.db
    .query("sessions")
    .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
    .unique();
  if (!session || session.revokedAt || session.expiresAt < Date.now()) {
    return null;
  }
  const user = await ctx.db.get(session.userId);
  if (!user || user.status !== "active") return null;
  return { user, session };
}

export type Viewer = {
  user: Doc<"users">;
  caps: Set<Capability>;
  can: (cap: Capability) => boolean;
  require: (cap: Capability) => void;
  hasRole: (role: Role) => boolean;
  /** Business Owner: full administrative control. Locks that guard normal
   * workflows (closed contracts, billed weeks, submitted originals…) step
   * aside for the Owner; every such change is audited as an override. */
  isOwner: boolean;
};

export function makeViewer(user: Doc<"users">): Viewer {
  const caps = capabilitiesFor(user.roles);
  return {
    user,
    caps,
    can: (cap) => caps.has(cap),
    require: (cap) => {
      if (!caps.has(cap)) fail("You don't have permission to do that.");
    },
    hasRole: (role) => user.roles.includes(role),
    isOwner: user.roles.includes("owner"),
  };
}

// Which Upwork profiles a user may see: every profile for agency-wide roles,
// otherwise only profiles they are currently assigned to.
export async function profileScope(
  ctx: QueryCtx,
  user: Doc<"users">,
): Promise<"all" | Set<Id<"upworkProfiles">>> {
  if (user.roles.some((r) => AGENCY_WIDE_ROLES.includes(r))) return "all";
  const now = Date.now();
  const assignments = await ctx.db
    .query("profileAssignments")
    .withIndex("by_user", (q) => q.eq("userId", user._id))
    .collect();
  return new Set(
    assignments
      .filter((a) => a.startAt <= now && (!a.endAt || a.endAt > now))
      .map((a) => a.profileId),
  );
}

// Human-readable IDs. Counters only ever increase, so codes are never recycled.
export async function nextCode(
  ctx: MutationCtx,
  prefix: string,
  opts: { yearly?: boolean; width?: number } = {},
): Promise<string> {
  const width = opts.width ?? 4;
  const year = new Date().getUTCFullYear();
  const key = opts.yearly ? `${prefix}-${year}` : prefix;
  const counter = await ctx.db
    .query("counters")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  const value = (counter?.value ?? 0) + 1;
  if (counter) await ctx.db.patch(counter._id, { value });
  else await ctx.db.insert("counters", { key, value });
  return `${key}-${String(value).padStart(width, "0")}`;
}

export async function audit(
  ctx: MutationCtx,
  actor: Doc<"users"> | null,
  event: {
    action: string;
    entityType: string;
    entityId: string;
    entityCode?: string;
    summary: string;
    before?: unknown;
    after?: unknown;
    reason?: string;
    clientId?: Id<"clients">;
    /** True when the Owner bypassed a workflow lock or used an Owner-only action. */
    override?: boolean;
  },
) {
  await ctx.db.insert("auditEvents", {
    at: Date.now(),
    actorId: actor?._id,
    actorName: actor?.name ?? "System",
    ...event,
    override: event.override || undefined,
  });
}

// Strip secrets before a user document leaves the server.
export function publicUser(user: Doc<"users">) {
  const { pinHash, pinSalt, ...rest } = user;
  return { ...rest, hasPin: Boolean(pinHash) };
}

// Ends a user's live sessions (sensitive changes, log out everywhere).
export async function revokeAllSessions(ctx: MutationCtx, userId: Id<"users">, reason: string, keep?: Id<"sessions">) {
  const sessions = await ctx.db
    .query("sessions")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  const now = Date.now();
  let count = 0;
  for (const s of sessions) {
    if (s._id === keep || s.revokedAt || s.expiresAt < now) continue;
    await ctx.db.patch(s._id, { revokedAt: now, revokedReason: reason });
    count++;
  }
  return count;
}
